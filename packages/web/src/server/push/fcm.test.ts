// @vitest-environment node

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  decodeJwt,
  decodeProtectedHeader,
  exportPKCS8,
  generateKeyPair,
} from "jose";
import { pino } from "pino";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { PushPayload } from "@/definitions/push.defn";
import {
  createFcmSender,
  type FcmServiceAccount,
  loadFcmServiceAccount,
} from "@/server/push/fcm";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL =
  "https://fcm.googleapis.com/v1/projects/assistant-test/messages:send";

const payload: PushPayload = {
  title: "AI Assistant",
  body: "Hello",
  tag: "message-1",
  url: "/?message=message-1",
  silent: false,
};

const target = { endpoint: "secret-registration-token", keys: null };

function urlOf(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

function bodyOf(init: RequestInit | undefined): string {
  const body = init?.body;
  if (body instanceof URLSearchParams) return body.toString();
  return typeof body === "string" ? body : "";
}

describe("loadFcmServiceAccount", () => {
  let dir: string;
  let fcmServiceAccountFile: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fcm-test-"));
    fcmServiceAccountFile = join(dir, "fcm-service-account.json");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("gives null without a file", () => {
    expect(loadFcmServiceAccount({ fcmServiceAccountFile })).toBeNull();
  });

  it("reads the fields it needs", () => {
    writeFileSync(
      fcmServiceAccountFile,
      JSON.stringify({
        type: "service_account",
        project_id: "assistant-test",
        client_email: "push@assistant-test.iam.gserviceaccount.com",
        private_key: "key",
      }),
    );

    expect(loadFcmServiceAccount({ fcmServiceAccountFile })).toEqual({
      project_id: "assistant-test",
      client_email: "push@assistant-test.iam.gserviceaccount.com",
      private_key: "key",
    });
  });

  it("rejects an invalid file", () => {
    writeFileSync(fcmServiceAccountFile, JSON.stringify({ project_id: "x" }));

    expect(() => loadFcmServiceAccount({ fcmServiceAccountFile })).toThrow(
      /invalid/,
    );
  });
});

describe("createFcmSender", () => {
  const logger = pino({ level: "silent" });
  let account: FcmServiceAccount;
  let now: number;
  const fetchMock = vi.fn<typeof fetch>();

  beforeAll(async () => {
    const { privateKey } = await generateKeyPair("RS256", {
      extractable: true,
    });
    account = {
      project_id: "assistant-test",
      client_email: "push@assistant-test.iam.gserviceaccount.com",
      private_key: await exportPKCS8(privateKey),
    };
  });

  beforeEach(() => {
    now = Date.UTC(2026, 9, 1);
    fetchMock.mockReset();
    fetchMock.mockImplementation((input) =>
      Promise.resolve(
        urlOf(input) === TOKEN_URL
          ? Response.json({ access_token: "access-1", expires_in: 3600 })
          : Response.json({ name: "projects/assistant-test/messages/1" }),
      ),
    );
  });

  function sender() {
    return createFcmSender({
      account,
      logger,
      fetch: fetchMock,
      now: () => now,
    });
  }

  function calls(url: string) {
    return fetchMock.mock.calls.filter(([input]) => urlOf(input) === url);
  }

  it("gets an access token with a signed service account JWT", async () => {
    await expect(sender()(target, payload, { urgency: "high" })).resolves.toBe(
      "sent",
    );

    const [, init] = calls(TOKEN_URL)[0] ?? [];
    const body = new URLSearchParams(bodyOf(init));
    expect(body.get("grant_type")).toBe(
      "urn:ietf:params:oauth:grant-type:jwt-bearer",
    );
    const assertion = body.get("assertion") ?? "";
    expect(decodeProtectedHeader(assertion)).toMatchObject({ alg: "RS256" });
    expect(decodeJwt(assertion)).toEqual({
      iss: account.client_email,
      aud: TOKEN_URL,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      iat: now / 1000,
      exp: now / 1000 + 3600,
    });
  });

  it.each([
    [false, "high", "attention", "high"],
    [true, "normal", "normal", "normal"],
  ] as const)(
    "sends silent=%s with %s urgency to the %s channel",
    async (silent, urgency, channel, priority) => {
      await sender()(target, { ...payload, silent }, { urgency });

      const [, init] = calls(SEND_URL)[0] ?? [];
      expect(new Headers(init?.headers).get("authorization")).toBe(
        "Bearer access-1",
      );
      expect(JSON.parse(bodyOf(init))).toEqual({
        message: {
          token: "secret-registration-token",
          notification: { title: "AI Assistant", body: "Hello" },
          data: { url: "/?message=message-1", tag: "message-1" },
          android: {
            priority,
            ttl: "86400s",
            notification: { tag: "message-1", channel_id: channel },
          },
        },
      });
    },
  );

  it("reuses the access token until shortly before it expires", async () => {
    const send = sender();
    await Promise.all([
      send(target, payload, { urgency: "high" }),
      send(target, payload, { urgency: "high" }),
    ]);
    now += 58 * 60 * 1000;
    await send(target, payload, { urgency: "high" });
    expect(calls(TOKEN_URL)).toHaveLength(1);

    now += 2 * 60 * 1000;
    await send(target, payload, { urgency: "high" });
    expect(calls(TOKEN_URL)).toHaveLength(2);
  });

  it.each([
    [404, "UNREGISTERED", "gone"],
    [403, "SENDER_ID_MISMATCH", "gone"],
    [400, "INVALID_ARGUMENT", "failed"],
    [503, "UNAVAILABLE", "failed"],
  ] as const)(
    "maps status %i with %s to %s",
    async (status, errorCode, result) => {
      fetchMock.mockImplementation((input) =>
        Promise.resolve(
          urlOf(input) === TOKEN_URL
            ? Response.json({ access_token: "access-1", expires_in: 3600 })
            : Response.json(
                {
                  error: {
                    status: "ERROR",
                    details: [
                      {
                        "@type":
                          "type.googleapis.com/google.firebase.fcm.v1.FcmError",
                        errorCode,
                      },
                    ],
                  },
                },
                { status },
              ),
        ),
      );
      const warn = vi.spyOn(logger, "warn");

      await expect(
        sender()(target, payload, { urgency: "high" }),
      ).resolves.toBe(result);

      expect(JSON.stringify(warn.mock.calls)).not.toContain(
        "secret-registration-token",
      );
      warn.mockRestore();
    },
  );

  it("fails when the token request fails", async () => {
    fetchMock.mockResolvedValue(new Response("no", { status: 400 }));

    await expect(sender()(target, payload, { urgency: "high" })).resolves.toBe(
      "failed",
    );
    expect(calls(SEND_URL)).toHaveLength(0);
  });

  it("gets a new access token after a 401", async () => {
    const send = sender();
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(
        Response.json({ access_token: "access-1", expires_in: 3600 }),
      ),
    );
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(new Response("", { status: 401 })),
    );

    await expect(send(target, payload, { urgency: "high" })).resolves.toBe(
      "failed",
    );
    await send(target, payload, { urgency: "high" });

    expect(calls(TOKEN_URL)).toHaveLength(2);
  });
});
