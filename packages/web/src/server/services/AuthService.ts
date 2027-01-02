import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticatorTransport } from "@simplewebauthn/server";
import { and, eq, gt } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type {
  PasskeyAuthenticationOptionsDto,
  PasskeyCreateInput,
  PasskeyRegistrationOptionsDto,
  SessionCreateInput,
} from "@/definitions/auth.defn";
import {
  createSession,
  createToken,
  deleteExpiredSessions,
  hashToken,
  SESSION_LIFETIME_MS,
} from "@/server/auth/tokens";
import type { Cradle } from "@/server/cradle";
import {
  passkeyTable,
  sessionTable,
  setupTokenTable,
} from "@/server/database/auth.schema";
import { nativeAppOrigins } from "@/server/web/nativeApps";

const CHALLENGE_LIFETIME_MS = 5 * 60 * 1000;
const SESSION_RENEW_AFTER_MS = 24 * 60 * 60 * 1000;

type Challenge =
  | { kind: "setup"; challenge: string; userHandle: string; expiresAt: number }
  | { kind: "signIn"; challenge: string; expiresAt: number };

export type SetupError =
  | { type: "SETUP_TOKEN_INVALID" }
  | { type: "CHALLENGE_INVALID" }
  | { type: "VERIFICATION_FAILED" };

export type SignInError =
  | { type: "CHALLENGE_INVALID" }
  | { type: "PASSKEY_UNKNOWN" }
  | { type: "VERIFICATION_FAILED" };

export type Session = { token: string; renewed: boolean };

type SignedChallenge = Challenge & { signature: string };

export class AuthService {
  readonly #challengeKey = randomBytes(32);
  readonly #usedChallenges = new Map<string, number>();

  constructor(private deps: Cradle) {}

  public async setupOptions(
    token: string,
  ): Promise<
    Result<PasskeyRegistrationOptionsDto, { type: "SETUP_TOKEN_INVALID" }>
  > {
    if (!this.#isSetupTokenValid(token)) {
      return err({ type: "SETUP_TOKEN_INVALID" });
    }
    const passkeys = this.deps.database
      .select({
        id: passkeyTable.id,
        userHandle: passkeyTable.userHandle,
        transports: passkeyTable.transports,
      })
      .from(passkeyTable)
      .all();
    const userHandle = passkeys[0]?.userHandle ?? createToken();
    const { rpID } = relyingParty(this.deps.appOrigin);
    const options = await generateRegistrationOptions({
      rpName: "AI Assistant",
      rpID,
      userName: "owner",
      userID: Buffer.from(userHandle, "base64url"),
      attestationType: "none",
      excludeCredentials: passkeys.map((passkey) => ({
        id: passkey.id,
        transports: passkey.transports as AuthenticatorTransport[],
      })),
      authenticatorSelection: {
        residentKey: "required",
        userVerification: "required",
      },
    });
    const challengeId = this.#issueChallenge({
      kind: "setup",
      challenge: options.challenge,
      userHandle,
      expiresAt: Date.now() + CHALLENGE_LIFETIME_MS,
    });
    return ok({ challengeId, options });
  }

  public async finishSetup(
    input: PasskeyCreateInput,
  ): Promise<Result<string, SetupError>> {
    if (!this.#isSetupTokenValid(input.token)) {
      return err({ type: "SETUP_TOKEN_INVALID" });
    }
    const challenge = this.#readChallenge(input.challengeId);
    if (challenge?.kind !== "setup") {
      return err({ type: "CHALLENGE_INVALID" });
    }
    this.#markUsed(challenge);
    const { rpID, origin } = relyingParty(this.deps.appOrigin);
    const verification = await verifyRegistrationResponse({
      response: input.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: [
        origin,
        ...nativeAppOrigins(this.deps.config.nativeApps),
      ],
      expectedRPID: rpID,
      requireUserVerification: true,
    }).catch(() => null);
    if (verification?.verified !== true) {
      return err({ type: "VERIFICATION_FAILED" });
    }
    const { credential } = verification.registrationInfo;

    return this.deps.database.transaction((tx) => {
      const used = tx
        .delete(setupTokenTable)
        .where(
          and(
            eq(setupTokenTable.id, hashToken(input.token)),
            gt(setupTokenTable.expiresAt, new Date()),
          ),
        )
        .run();
      if (Number(used.changes) === 0) {
        return err({ type: "SETUP_TOKEN_INVALID" } as const);
      }
      tx.insert(passkeyTable)
        .values({
          id: credential.id,
          userHandle: challenge.userHandle,
          publicKey: Buffer.from(credential.publicKey),
          counter: credential.counter,
          transports: credential.transports ?? [],
        })
        .run();
      return ok(createSession(tx));
    });
  }

  public async signInOptions(): Promise<PasskeyAuthenticationOptionsDto> {
    const options = await generateAuthenticationOptions({
      rpID: relyingParty(this.deps.appOrigin).rpID,
      userVerification: "required",
    });
    const challengeId = this.#issueChallenge({
      kind: "signIn",
      challenge: options.challenge,
      expiresAt: Date.now() + CHALLENGE_LIFETIME_MS,
    });
    return { challengeId, options };
  }

  public async signIn(
    input: SessionCreateInput,
  ): Promise<Result<string, SignInError>> {
    const challenge = this.#readChallenge(input.challengeId);
    if (challenge?.kind !== "signIn") {
      return err({ type: "CHALLENGE_INVALID" });
    }
    const passkey = this.deps.database
      .select()
      .from(passkeyTable)
      .where(eq(passkeyTable.id, input.response.id))
      .get();
    if (passkey === undefined) {
      return err({ type: "PASSKEY_UNKNOWN" });
    }
    this.#markUsed(challenge);
    const { rpID, origin } = relyingParty(this.deps.appOrigin);
    const verification = await verifyAuthenticationResponse({
      response: input.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: [
        origin,
        ...nativeAppOrigins(this.deps.config.nativeApps),
      ],
      expectedRPID: rpID,
      credential: {
        id: passkey.id,
        publicKey: new Uint8Array(passkey.publicKey),
        counter: passkey.counter,
        transports: passkey.transports,
      },
      requireUserVerification: true,
    }).catch(() => null);
    if (verification?.verified !== true) {
      return err({ type: "VERIFICATION_FAILED" });
    }

    return this.deps.database.transaction((tx) => {
      tx.update(passkeyTable)
        .set({
          counter: verification.authenticationInfo.newCounter,
          lastUsedAt: new Date(),
        })
        .where(eq(passkeyTable.id, passkey.id))
        .run();
      deleteExpiredSessions(tx);
      return ok(createSession(tx));
    });
  }

  public deleteExpiredSessions(): void {
    deleteExpiredSessions(this.deps.database);
  }

  public accountId(): string | null {
    const passkey = this.deps.database
      .select({ userHandle: passkeyTable.userHandle })
      .from(passkeyTable)
      .limit(1)
      .get();
    if (passkey === undefined) return null;
    return createHash("sha256")
      .update(`account:${passkey.userHandle}`)
      .digest("base64url");
  }

  public hasSession(token: string): boolean {
    return this.#findSessionExpiry(hashToken(token)) !== null;
  }

  public getSession(token: string): Session | null {
    const id = hashToken(token);
    const expiresAt = this.#findSessionExpiry(id);
    if (expiresAt === null) {
      return null;
    }
    const now = Date.now();
    if (expiresAt + SESSION_RENEW_AFTER_MS > now + SESSION_LIFETIME_MS) {
      return { token, renewed: false };
    }
    this.deps.database
      .update(sessionTable)
      .set({ expiresAt: new Date(now + SESSION_LIFETIME_MS) })
      .where(eq(sessionTable.id, id))
      .run();
    return { token, renewed: true };
  }

  public signOut(token: string): void {
    this.deps.database
      .delete(sessionTable)
      .where(eq(sessionTable.id, hashToken(token)))
      .run();
  }

  #findSessionExpiry(id: string): number | null {
    const session = this.deps.database
      .select({ expiresAt: sessionTable.expiresAt })
      .from(sessionTable)
      .where(eq(sessionTable.id, id))
      .get();
    const expiresAt = session?.expiresAt.getTime();
    return expiresAt !== undefined && expiresAt > Date.now() ? expiresAt : null;
  }

  #isSetupTokenValid(token: string): boolean {
    const row = this.deps.database
      .select({ id: setupTokenTable.id })
      .from(setupTokenTable)
      .where(
        and(
          eq(setupTokenTable.id, hashToken(token)),
          gt(setupTokenTable.expiresAt, new Date()),
        ),
      )
      .get();
    return row !== undefined;
  }

  #issueChallenge(challenge: Challenge): string {
    const payload = Buffer.from(JSON.stringify(challenge)).toString(
      "base64url",
    );
    return `${payload}.${this.#sign(payload)}`;
  }

  #readChallenge(id: string): SignedChallenge | undefined {
    const now = Date.now();
    for (const [used, expiresAt] of this.#usedChallenges) {
      if (expiresAt > now) break;
      this.#usedChallenges.delete(used);
    }
    const [payload, signature, ...rest] = id.split(".");
    if (payload === undefined || signature === undefined || rest.length > 0) {
      return undefined;
    }
    const expected = Buffer.from(this.#sign(payload));
    const given = Buffer.from(signature);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return undefined;
    }
    const challenge = JSON.parse(
      Buffer.from(payload, "base64url").toString(),
    ) as Challenge;
    if (challenge.expiresAt <= now || this.#usedChallenges.has(signature)) {
      return undefined;
    }
    return { ...challenge, signature };
  }

  #markUsed(challenge: SignedChallenge) {
    this.#usedChallenges.set(challenge.signature, challenge.expiresAt);
  }

  #sign(payload: string): string {
    return createHmac("sha256", this.#challengeKey)
      .update(payload)
      .digest("base64url");
  }
}

function relyingParty(appOrigin: string) {
  const origin = new URL(appOrigin);
  return { rpID: origin.hostname, origin: origin.origin };
}
