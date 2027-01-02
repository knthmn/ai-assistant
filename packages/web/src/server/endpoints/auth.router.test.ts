import { call } from "@orpc/server";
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

import { CHAT_STREAM_HEARTBEAT_MS } from "@/definitions/message.defn";
import { UI_BUILD } from "@/lib/uiBuild";
import { createSetupToken, revokeAll } from "@/server/auth/tokens";
import { passkeyTable } from "@/server/database/auth.schema";
import { authRouter } from "@/server/endpoints/auth.router";
import { chatRouter } from "@/server/endpoints/chat.router";
import { useTestDependencies } from "@/server/testUtils";

vi.mock("@simplewebauthn/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@simplewebauthn/server")>()),
  verifyRegistrationResponse: vi.fn(),
  verifyAuthenticationResponse: vi.fn(),
}));

const signedInStatus = {
  signedIn: true,
  accountId: expect.stringMatching(/^[\w-]{43}$/) as string,
  uiBuild: UI_BUILD,
};
const signedOutStatus = {
  signedIn: false,
  accountId: null,
  uiBuild: UI_BUILD,
};

describe("authRouter", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();

  beforeEach(() => {
    vi.mocked(verifyRegistrationResponse).mockResolvedValue({
      verified: true,
      registrationInfo: {
        credential: {
          id: "cred-1",
          publicKey: new Uint8Array([1]),
          counter: 0,
          transports: [],
        },
      },
    } as unknown as Awaited<ReturnType<typeof verifyRegistrationResponse>>);
    vi.mocked(verifyAuthenticationResponse).mockResolvedValue({
      verified: true,
      authenticationInfo: { newCounter: 1 },
    } as Awaited<ReturnType<typeof verifyAuthenticationResponse>>);
  });

  afterEach(() => {
    vi.useRealTimers();
    nukeAppState();
  });

  function context(headers = new Headers()) {
    const resHeaders = new Headers();
    return {
      resHeaders,
      options: {
        context: { headers, cradle: getContainer().cradle, resHeaders },
      },
    };
  }

  async function setUp() {
    const token = createSetupToken(getContainer().cradle.database);
    const { challengeId } = await call(
      authRouter.setupOptions,
      { token },
      context().options,
    );
    const { resHeaders, options } = context();
    const status = await call(
      authRouter.setup,
      {
        token,
        challengeId,
        response: { id: "cred-1" } as RegistrationResponseJSON,
      },
      options,
    );
    return { status, cookie: resHeaders.get("set-cookie") ?? "" };
  }

  function cookieHeaders(setCookie: string) {
    return new Headers({ cookie: setCookie.split(";")[0] ?? "" });
  }

  it("sets a strict session cookie after setup", async () => {
    const { status, cookie } = await setUp();

    expect(status).toEqual(signedInStatus);
    expect(cookie).toMatch(/^session=[\w-]{43};/);
    expect(cookie).toContain("Max-Age=2592000");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
  });

  it("keeps the account ID for a second passkey and hides the user handle", async () => {
    const first = await setUp();
    vi.mocked(verifyRegistrationResponse).mockResolvedValue({
      verified: true,
      registrationInfo: {
        credential: {
          id: "cred-2",
          publicKey: new Uint8Array([2]),
          counter: 0,
          transports: [],
        },
      },
    } as unknown as Awaited<ReturnType<typeof verifyRegistrationResponse>>);

    const second = await setUp();

    expect(second.status.accountId).toBe(first.status.accountId);
    const passkeys = getContainer()
      .cradle.database.select()
      .from(passkeyTable)
      .all();
    expect(passkeys).toHaveLength(2);
    expect(passkeys.map((row) => row.userHandle)).not.toContain(
      first.status.accountId,
    );
  });

  it("signs in and reports the status", async () => {
    await setUp();
    const { challengeId } = await call(
      authRouter.signInOptions,
      undefined,
      context().options,
    );
    const { resHeaders, options } = context();

    await call(
      authRouter.signIn,
      {
        challengeId,
        response: { id: "cred-1" } as AuthenticationResponseJSON,
      },
      options,
    );
    const headers = cookieHeaders(resHeaders.get("set-cookie") ?? "");

    await expect(
      call(authRouter.status, undefined, context(headers).options),
    ).resolves.toEqual(signedInStatus);
    await expect(
      call(authRouter.status, undefined, context().options),
    ).resolves.toEqual(signedOutStatus);
  });

  it.each([
    ["an unknown passkey", "cred-2", "PASSKEY_UNKNOWN", 401],
    ["a failed assertion", "cred-1", "VERIFICATION_FAILED", 401],
  ])("rejects %s", async (_, id, code, status) => {
    await setUp();
    vi.mocked(verifyAuthenticationResponse).mockResolvedValueOnce({
      verified: false,
    } as Awaited<ReturnType<typeof verifyAuthenticationResponse>>);
    const { challengeId } = await call(
      authRouter.signInOptions,
      undefined,
      context().options,
    );

    await expect(
      call(
        authRouter.signIn,
        { challengeId, response: { id } as AuthenticationResponseJSON },
        context().options,
      ),
    ).rejects.toMatchObject({ code, status });
  });

  it("rejects a credential response without a string id", async () => {
    const { challengeId } = await call(
      authRouter.signInOptions,
      undefined,
      context().options,
    );

    await expect(
      call(
        authRouter.signIn,
        {
          challengeId,
          response: { id: {} } as unknown as AuthenticationResponseJSON,
        },
        context().options,
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects an invalid setup token", async () => {
    await expect(
      call(authRouter.setupOptions, { token: "unknown" }, context().options),
    ).rejects.toMatchObject({ code: "SETUP_TOKEN_INVALID", status: 400 });
  });

  it("renews the cookie of a day-old session", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { cookie } = await setUp();
    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    const { resHeaders, options } = context(cookieHeaders(cookie));

    await call(chatRouter.list, {}, options);

    expect(resHeaders.get("set-cookie")).toBe(cookie);
  });

  it("renews the cookie when the status is checked a day later", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { cookie } = await setUp();
    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    const { resHeaders, options } = context(cookieHeaders(cookie));

    await call(authRouter.status, undefined, options);

    expect(resHeaders.get("set-cookie")).toBe(cookie);
  });

  it("leaves the daily renewal to requests that can send the cookie", async () => {
    vi.useFakeTimers();
    const { cookie } = await setUp();
    const events = await call(
      chatRouter.stream,
      {},
      context(cookieHeaders(cookie)).options,
    );
    await events.next();

    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    await events.next();
    await events.return(undefined);
    const { resHeaders, options } = context(cookieHeaders(cookie));
    await call(chatRouter.list, {}, options);

    expect(resHeaders.get("set-cookie")).toBe(cookie);
  });

  it("signs out and clears the cookie", async () => {
    const headers = signedInHeaders();
    const { resHeaders, options } = context(headers);

    await expect(call(authRouter.signOut, undefined, options)).resolves.toEqual(
      signedOutStatus,
    );

    expect(resHeaders.get("set-cookie")).toContain("session=;");
    expect(resHeaders.get("set-cookie")).toContain("Max-Age=0");
    await expect(
      call(chatRouter.list, {}, context(headers).options),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it.each([
    ["chat.list", () => call(chatRouter.list, {}, context().options)],
    [
      "chat.send",
      () =>
        call(
          chatRouter.send,
          { text: "Hi", clientKey: "0d3b4c8e-6f1a-4b2c-9d7e-123456789abc" },
          context().options,
        ),
    ],
    ["chat.stream", () => call(chatRouter.stream, {}, context().options)],
    [
      "auth.signOut",
      () => call(authRouter.signOut, undefined, context().options),
    ],
  ])("rejects %s without a session", async (_, run) => {
    await expect(run()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      status: 401,
    });
  });

  it("ends a stream at the heartbeat after the session ends", async () => {
    vi.useFakeTimers();
    const headers = signedInHeaders();
    const events = await call(chatRouter.stream, {}, context(headers).options);
    await events.next();
    await events.next();

    revokeAll(getContainer().cradle.database, { passkeys: false });
    const next = events.next();
    await vi.advanceTimersByTimeAsync(CHAT_STREAM_HEARTBEAT_MS);

    await expect(next).resolves.toMatchObject({ done: true });
  });
});
