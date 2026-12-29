import { createLocalJWKSet, type JSONWebKeySet, jwtVerify } from "jose";
import { JWKSNoMatchingKey } from "jose/errors";
import * as z from "zod";

import type { Cradle } from "@/server/cradle";
import { gmailPushEndpoint } from "@/server/watches/gmailPushEndpoint";
import {
  updateSource,
  watchConnections,
  watchSource,
} from "@/server/watches/store";

const GOOGLE_KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const KEYS_LIFETIME_MS = 60 * 60 * 1000;
const KEYS_RETRY_MS = 60 * 1000;

const Keys = z.looseObject({
  keys: z.array(z.looseObject({ kty: z.string() })).max(20),
});
const Claims = z.object({
  email: z.string(),
  email_verified: z.literal(true),
});
const Push = z.object({ message: z.object({ data: z.string() }) });
const Notification = z.object({ emailAddress: z.string() });

export type PushOutcome = "accepted" | "unknown" | "rejected" | "unavailable";

export class GmailPushService {
  #keys: { value: JSONWebKeySet; at: number } | undefined;
  #loading: Promise<JSONWebKeySet> | undefined;
  constructor(private deps: Cradle) {}

  public async authenticate(
    connectionId: string,
    authorization: string | null,
  ): Promise<PushOutcome> {
    const { database, appOrigin } = this.deps;
    const source = watchSource(database, connectionId);
    if (source?.serviceAccount == null) return "unknown";
    const token = /^Bearer ([\w.-]+)$/iu.exec(authorization ?? "")?.[1];
    if (token === undefined) return "rejected";
    let email: string;
    try {
      email = await this.#verify(
        token,
        gmailPushEndpoint(appOrigin, connectionId),
      );
    } catch (error) {
      if (error instanceof KeysUnavailableError) return "unavailable";
      return "rejected";
    }
    const matches = email.toLowerCase() === source.serviceAccount;
    if (!matches && source.pushProblem === null)
      updateSource(database, connectionId, { pushProblem: "account" });
    if (matches && source.pushProblem === "account")
      updateSource(database, connectionId, { pushProblem: null });
    return matches ? "accepted" : "rejected";
  }

  public receive(connectionId: string, body: string): void {
    const address = notifiedAddress(body);
    const { database, watchCheck } = this.deps;
    const connection = watchConnections(database).get(connectionId);
    if (
      address !== undefined &&
      connection?.account.toLowerCase() === address.toLowerCase()
    )
      watchCheck.notified(connectionId);
  }

  async #verify(token: string, audience: string): Promise<string> {
    const verify = async (keys: JSONWebKeySet) => {
      const { payload } = await jwtVerify(token, createLocalJWKSet(keys), {
        algorithms: ["RS256"],
        issuer: GOOGLE_ISSUERS,
        audience,
        clockTolerance: 60,
        requiredClaims: ["exp", "iat"],
      });
      return Claims.parse(payload).email;
    };
    try {
      return await verify(await this.#googleKeys(KEYS_LIFETIME_MS));
    } catch (error) {
      if (!(error instanceof JWKSNoMatchingKey)) throw error;
      return verify(await this.#googleKeys(KEYS_RETRY_MS));
    }
  }

  async #googleKeys(maxAge: number): Promise<JSONWebKeySet> {
    if (this.#keys !== undefined && Date.now() - this.#keys.at < maxAge)
      return this.#keys.value;
    this.#loading ??= this.#loadKeys().finally(() => {
      this.#loading = undefined;
    });
    return this.#loading;
  }

  async #loadKeys(): Promise<JSONWebKeySet> {
    try {
      const response = await this.deps.oauthHttp(GOOGLE_KEYS_URL, {
        method: "GET",
      });
      const value = Keys.parse(response.body);
      this.#keys = { value, at: Date.now() };
      return value;
    } catch {
      throw new KeysUnavailableError();
    }
  }
}

class KeysUnavailableError extends Error {}

function notifiedAddress(body: string): string | undefined {
  try {
    const push = Push.parse(JSON.parse(body));
    return Notification.parse(
      JSON.parse(Buffer.from(push.message.data, "base64").toString("utf8")),
    ).emailAddress;
  } catch {
    return undefined;
  }
}
