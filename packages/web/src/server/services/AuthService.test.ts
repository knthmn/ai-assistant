import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import {
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  createSetupToken,
  revokeAll,
  SETUP_TOKEN_LIFETIME_MS,
} from "@/server/auth/tokens";
import { passkeyTable, sessionTable } from "@/server/database/auth.schema";
import { useTestDependencies } from "@/server/testUtils";

vi.mock("@simplewebauthn/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@simplewebauthn/server")>()),
  verifyRegistrationResponse: vi.fn(),
  verifyAuthenticationResponse: vi.fn(),
}));

const DAY_MS = 24 * 60 * 60 * 1000;

function registration(id: string) {
  return { id } as RegistrationResponseJSON;
}

function assertion(id: string) {
  return { id } as AuthenticationResponseJSON;
}

describe("AuthService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-19T00:00:00Z"));
    vi.mocked(verifyRegistrationResponse).mockImplementation((options) =>
      Promise.resolve({
        verified: true,
        registrationInfo: {
          credential: {
            id: options.response.id,
            publicKey: new Uint8Array([1, 2, 3]),
            counter: 0,
            transports: ["internal"],
          },
        },
      } as Awaited<ReturnType<typeof verifyRegistrationResponse>>),
    );
    vi.mocked(verifyAuthenticationResponse).mockResolvedValue({
      verified: true,
      authenticationInfo: { newCounter: 7 },
    } as Awaited<ReturnType<typeof verifyAuthenticationResponse>>);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(verifyRegistrationResponse).mockReset();
    vi.mocked(verifyAuthenticationResponse).mockReset();
    nukeAppState();
  });

  function cradle() {
    return getContainer().cradle;
  }

  async function addPasskey(id: string) {
    const token = createSetupToken(cradle().database);
    const options = (await cradle().auth.setupOptions(token))._unsafeUnwrap();
    const session = (
      await cradle().auth.finishSetup({
        token,
        challengeId: options.challengeId,
        response: registration(id),
      })
    )._unsafeUnwrap();
    return { options, session };
  }

  async function signIn(id: string) {
    const { challengeId } = await cradle().auth.signInOptions();
    return cradle().auth.signIn({ challengeId, response: assertion(id) });
  }

  function passkeys() {
    return cradle().database.select().from(passkeyTable).all();
  }

  describe("setup", () => {
    it("stores the passkey and signs in", async () => {
      const { session } = await addPasskey("cred-1");

      expect(passkeys()).toMatchObject([
        { id: "cred-1", counter: 0, transports: ["internal"] },
      ]);
      expect(cradle().auth.getSession(session)).not.toBeNull();
      expect(vi.mocked(verifyRegistrationResponse)).toHaveBeenCalledWith(
        expect.objectContaining({
          expectedOrigin: ["https://test.local"],
          expectedRPID: "test.local",
          requireUserVerification: true,
        }),
      );
    });

    it("asks for a discoverable passkey with user verification", async () => {
      const { options } = await addPasskey("cred-1");

      expect(options.options).toMatchObject({
        rp: { id: "test.local" },
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
      });
    });

    it("reuses the user handle and excludes existing passkeys", async () => {
      const first = await addPasskey("cred-1");
      const second = await addPasskey("cred-2");

      expect(second.options.options.user.id).toBe(
        first.options.options.user.id,
      );
      expect(second.options.options.excludeCredentials).toMatchObject([
        { id: "cred-1" },
      ]);
      expect(new Set(passkeys().map((row) => row.userHandle)).size).toBe(1);
    });

    it("rejects an unknown setup token", async () => {
      const result = await cradle().auth.setupOptions("unknown");

      expect(result._unsafeUnwrapErr()).toEqual({
        type: "SETUP_TOKEN_INVALID",
      });
    });

    it("rejects a setup token after 15 minutes", async () => {
      const token = createSetupToken(cradle().database);

      vi.setSystemTime(Date.now() + SETUP_TOKEN_LIFETIME_MS + 1);

      expect((await cradle().auth.setupOptions(token)).isErr()).toBe(true);
    });

    it("rejects a setup token that was used", async () => {
      const token = createSetupToken(cradle().database);
      const { challengeId } = (
        await cradle().auth.setupOptions(token)
      )._unsafeUnwrap();
      await cradle().auth.finishSetup({
        token,
        challengeId,
        response: registration("cred-1"),
      });

      const again = await cradle().auth.setupOptions(token);

      expect(again._unsafeUnwrapErr()).toEqual({ type: "SETUP_TOKEN_INVALID" });
    });

    it("uses a challenge only once", async () => {
      const token = createSetupToken(cradle().database);
      const { challengeId } = (
        await cradle().auth.setupOptions(token)
      )._unsafeUnwrap();
      vi.mocked(verifyRegistrationResponse).mockResolvedValueOnce({
        verified: false,
      });
      const input = { token, challengeId, response: registration("cred-1") };

      const first = await cradle().auth.finishSetup(input);
      const second = await cradle().auth.finishSetup(input);

      expect(first._unsafeUnwrapErr()).toEqual({ type: "VERIFICATION_FAILED" });
      expect(second._unsafeUnwrapErr()).toEqual({ type: "CHALLENGE_INVALID" });
      expect(passkeys()).toEqual([]);
    });

    it("rejects a challenge after 5 minutes", async () => {
      const token = createSetupToken(cradle().database);
      const { challengeId } = (
        await cradle().auth.setupOptions(token)
      )._unsafeUnwrap();

      vi.setSystemTime(Date.now() + 5 * 60 * 1000 + 1);
      const result = await cradle().auth.finishSetup({
        token,
        challengeId,
        response: registration("cred-1"),
      });

      expect(result._unsafeUnwrapErr()).toEqual({ type: "CHALLENGE_INVALID" });
    });

    it("rejects a sign-in challenge for setup", async () => {
      const token = createSetupToken(cradle().database);
      const { challengeId } = await cradle().auth.signInOptions();

      const result = await cradle().auth.finishSetup({
        token,
        challengeId,
        response: registration("cred-1"),
      });

      expect(result._unsafeUnwrapErr()).toEqual({ type: "CHALLENGE_INVALID" });
    });

    it("fails when the verification throws", async () => {
      const token = createSetupToken(cradle().database);
      const { challengeId } = (
        await cradle().auth.setupOptions(token)
      )._unsafeUnwrap();
      vi.mocked(verifyRegistrationResponse).mockRejectedValueOnce(
        new Error("bad attestation"),
      );

      const result = await cradle().auth.finishSetup({
        token,
        challengeId,
        response: registration("cred-1"),
      });

      expect(result._unsafeUnwrapErr()).toEqual({
        type: "VERIFICATION_FAILED",
      });
    });

    it("rejects a changed challenge id", async () => {
      await addPasskey("cred-1");
      const { challengeId } = await cradle().auth.signInOptions();
      const [payload, signature] = challengeId.split(".");
      const forged = `${Buffer.from(
        JSON.stringify({
          kind: "signIn",
          challenge: "chosen",
          expiresAt: Date.now() + 60_000,
        }),
      ).toString("base64url")}.${signature ?? ""}`;

      const result = await cradle().auth.signIn({
        challengeId: forged,
        response: assertion("cred-1"),
      });

      expect(payload).toBeDefined();
      expect(result._unsafeUnwrapErr()).toEqual({ type: "CHALLENGE_INVALID" });
    });

    it("keeps a challenge valid however many others are issued", async () => {
      await addPasskey("cred-1");
      const first = await cradle().auth.signInOptions();
      for (let index = 0; index < 500; index++) {
        await cradle().auth.signInOptions();
      }

      const result = await cradle().auth.signIn({
        challengeId: first.challengeId,
        response: assertion("cred-1"),
      });

      expect(result.isOk()).toBe(true);
    });

    it("registers only one passkey for concurrent uses of one link", async () => {
      const token = createSetupToken(cradle().database);
      const first = (await cradle().auth.setupOptions(token))._unsafeUnwrap();
      const second = (await cradle().auth.setupOptions(token))._unsafeUnwrap();

      const results = await Promise.all([
        cradle().auth.finishSetup({
          token,
          challengeId: first.challengeId,
          response: registration("cred-1"),
        }),
        cradle().auth.finishSetup({
          token,
          challengeId: second.challengeId,
          response: registration("cred-2"),
        }),
      ]);

      expect(results.filter((result) => result.isOk())).toHaveLength(1);
      expect(
        results.find((result) => result.isErr())?._unsafeUnwrapErr(),
      ).toEqual({ type: "SETUP_TOKEN_INVALID" });
      expect(passkeys()).toHaveLength(1);
    });

    it("rejects a link that expires during verification", async () => {
      const token = createSetupToken(cradle().database);
      const { challengeId } = (
        await cradle().auth.setupOptions(token)
      )._unsafeUnwrap();
      vi.mocked(verifyRegistrationResponse).mockImplementationOnce(
        (options) => {
          vi.setSystemTime(Date.now() + SETUP_TOKEN_LIFETIME_MS);
          return Promise.resolve({
            verified: true,
            registrationInfo: {
              credential: {
                id: options.response.id,
                publicKey: new Uint8Array([1]),
                counter: 0,
                transports: [],
              },
            },
          } as unknown as Awaited<
            ReturnType<typeof verifyRegistrationResponse>
          >);
        },
      );

      const result = await cradle().auth.finishSetup({
        token,
        challengeId,
        response: registration("cred-1"),
      });

      expect(result._unsafeUnwrapErr()).toEqual({
        type: "SETUP_TOKEN_INVALID",
      });
      expect(passkeys()).toEqual([]);
    });
  });

  describe("sign-in", () => {
    it("signs in with a stored passkey and updates its counter", async () => {
      await addPasskey("cred-1");

      const session = (await signIn("cred-1"))._unsafeUnwrap();

      expect(cradle().auth.getSession(session)).not.toBeNull();
      expect(passkeys()).toMatchObject([
        { counter: 7, lastUsedAt: new Date() },
      ]);
      expect(vi.mocked(verifyAuthenticationResponse)).toHaveBeenCalledWith(
        expect.objectContaining({
          credential: expect.objectContaining({
            id: "cred-1",
            counter: 0,
          }) as unknown,
          requireUserVerification: true,
        }),
      );
    });

    it("accepts the origin of a configured Android app", async () => {
      await addPasskey("cred-1");
      const { android } = cradle().config.nativeApps;
      android.push({
        packageName: "app.example.assistant",
        sha256CertFingerprints: [Array(32).fill("0F").join(":")],
      });

      try {
        await signIn("cred-1");
      } finally {
        android.length = 0;
      }

      expect(vi.mocked(verifyAuthenticationResponse)).toHaveBeenCalledWith(
        expect.objectContaining({
          expectedOrigin: [
            "https://test.local",
            `android:apk-key-hash:${Buffer.alloc(32, 0x0f).toString("base64url")}`,
          ],
        }),
      );
    });

    it("uses a sign-in challenge only once, even after a failed check", async () => {
      await addPasskey("cred-1");
      const { challengeId } = await cradle().auth.signInOptions();
      vi.mocked(verifyAuthenticationResponse).mockResolvedValueOnce({
        verified: false,
      } as Awaited<ReturnType<typeof verifyAuthenticationResponse>>);
      const input = { challengeId, response: assertion("cred-1") };

      const first = await cradle().auth.signIn(input);
      const second = await cradle().auth.signIn(input);

      expect(first._unsafeUnwrapErr()).toEqual({ type: "VERIFICATION_FAILED" });
      expect(second._unsafeUnwrapErr()).toEqual({ type: "CHALLENGE_INVALID" });
    });

    it("keeps the challenge when the passkey is unknown", async () => {
      await addPasskey("cred-1");
      const { challengeId } = await cradle().auth.signInOptions();

      const unknown = await cradle().auth.signIn({
        challengeId,
        response: assertion("cred-2"),
      });
      const known = await cradle().auth.signIn({
        challengeId,
        response: assertion("cred-1"),
      });

      expect(unknown._unsafeUnwrapErr()).toEqual({ type: "PASSKEY_UNKNOWN" });
      expect(known.isOk()).toBe(true);
    });

    it("rejects an unknown passkey", async () => {
      expect((await signIn("cred-1"))._unsafeUnwrapErr()).toEqual({
        type: "PASSKEY_UNKNOWN",
      });
    });

    it("fails when the assertion does not verify", async () => {
      await addPasskey("cred-1");
      vi.mocked(verifyAuthenticationResponse).mockResolvedValueOnce({
        verified: false,
      } as Awaited<ReturnType<typeof verifyAuthenticationResponse>>);

      expect((await signIn("cred-1"))._unsafeUnwrapErr()).toEqual({
        type: "VERIFICATION_FAILED",
      });
    });

    it("deletes expired sessions", async () => {
      const { session } = await addPasskey("cred-1");
      vi.setSystemTime(Date.now() + 31 * DAY_MS);

      await signIn("cred-1");

      const ids = cradle()
        .database.select({ id: sessionTable.id })
        .from(sessionTable)
        .all();
      expect(ids).toHaveLength(1);
      expect(cradle().auth.getSession(session)).toBeNull();
    });
  });

  describe("sessions", () => {
    it("ends a session after 30 days without use", async () => {
      const { session } = await addPasskey("cred-1");

      vi.setSystemTime(Date.now() + 30 * DAY_MS);

      expect(cradle().auth.getSession(session)).toBeNull();
    });

    it("renews a session once a day", async () => {
      const { session } = await addPasskey("cred-1");

      vi.setSystemTime(Date.now() + DAY_MS - 1);
      expect(cradle().auth.getSession(session)?.renewed).toBe(false);
      vi.setSystemTime(Date.now() + 1);
      const renewed = cradle().auth.getSession(session);
      expect(renewed?.renewed).toBe(true);
      expect(cradle().auth.getSession(session)?.renewed).toBe(false);

      vi.setSystemTime(Date.now() + 29 * DAY_MS);
      expect(cradle().auth.getSession(session)).not.toBeNull();
    });

    it("rejects an unknown token", () => {
      expect(cradle().auth.getSession("unknown")).toBeNull();
      expect(cradle().auth.hasSession("unknown")).toBe(false);
    });

    it("checks a session without renewing it", async () => {
      const { session } = await addPasskey("cred-1");
      vi.setSystemTime(Date.now() + 2 * DAY_MS);

      expect(cradle().auth.hasSession(session)).toBe(true);
      expect(cradle().auth.getSession(session)?.renewed).toBe(true);

      vi.setSystemTime(Date.now() + 30 * DAY_MS);
      expect(cradle().auth.hasSession(session)).toBe(false);
    });

    it("ends a session on sign-out", async () => {
      const { session } = await addPasskey("cred-1");

      cradle().auth.signOut(session);

      expect(cradle().auth.getSession(session)).toBeNull();
    });

    it("revokes all sessions and setup links and keeps passkeys unless asked", async () => {
      const { session } = await addPasskey("cred-1");
      const link = createSetupToken(cradle().database);

      expect(revokeAll(cradle().database, { passkeys: false })).toEqual({
        sessions: 1,
        setupTokens: 1,
        passkeys: 0,
      });
      expect((await cradle().auth.setupOptions(link)).isErr()).toBe(true);
      expect(cradle().auth.getSession(session)).toBeNull();
      expect(passkeys()).toHaveLength(1);

      expect(revokeAll(cradle().database, { passkeys: true })).toEqual({
        sessions: 0,
        setupTokens: 0,
        passkeys: 1,
      });
      expect(passkeys()).toEqual([]);
    });
  });
});
