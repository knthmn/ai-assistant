import { exportJWK, generateKeyPair, SignJWT } from "jose";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vite-plus/test";

import { oauthJsonResponse } from "@/server/oauth/fakeOAuthServer";
import { OAuthTestHttp } from "@/server/oauth/oauthLifecycleTestUtils";
import { useTestDependencies } from "@/server/testUtils";
import {
  gmailPushResponse,
  PUSH_BODY_MAX_BYTES,
} from "@/server/watches/gmailPushResponse";
import { touchSource, updateSource } from "@/server/watches/store";
import { ACCOUNT, seedGoogleConnection } from "@/server/watches/watchTestUtils";

const endpoint = "https://test.local/api/webhooks/gmail/one";
const serviceAccount = "push@example-project.iam.gserviceaccount.com";

describe("gmailPushResponse", () => {
  const http = new OAuthTestHttp();
  const { getContainer, nukeAppState } = useTestDependencies({
    oauthHttp: http.http,
  });
  let keys: Awaited<ReturnType<typeof generateKeyPair>>;
  let notified: MockInstance;

  beforeAll(async () => {
    keys = await generateKeyPair("RS256", { extractable: true });
  });
  beforeEach(async () => {
    const { cradle } = getContainer();
    seedGoogleConnection(cradle);
    touchSource(cradle.database, "one");
    updateSource(cradle.database, "one", {
      topic: "projects/example-project/topics/gmail",
      serviceAccount,
    });
    const jwk = { ...(await exportJWK(keys.publicKey)), kid: "k1" };
    http.handler = () => oauthJsonResponse({ keys: [jwk] });
    notified = vi
      .spyOn(cradle.watchCheck, "notified")
      .mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    nukeAppState();
  });

  function token(
    claims: Record<string, unknown> = {},
    options: { audience?: string; issuer?: string; key?: CryptoKey } = {},
  ) {
    return new SignJWT({
      email: serviceAccount,
      email_verified: true,
      ...claims,
    })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(options.issuer ?? "https://accounts.google.com")
      .setAudience(options.audience ?? endpoint)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(options.key ?? keys.privateKey);
  }
  async function post(
    jwt: string | undefined,
    { address = ACCOUNT, body = notification(address), id = "one" } = {},
  ) {
    const response = await gmailPushResponse({
      request: new Request(endpoint, {
        method: "POST",
        body,
        headers: jwt === undefined ? {} : { authorization: `Bearer ${jwt}` },
      }),
      cradle: getContainer().cradle,
      connectionId: id,
    });
    return response.status;
  }
  const notification = (emailAddress: string) =>
    JSON.stringify({
      message: {
        data: Buffer.from(
          JSON.stringify({ emailAddress, historyId: 1 }),
        ).toString("base64"),
      },
    });

  it("starts a check for a genuine notification", async () => {
    expect(await post(await token())).toBe(204);
    expect(notified).toHaveBeenCalledExactlyOnceWith("one");
  });

  it("acknowledges notifications for another address or with a bad body without a check", async () => {
    expect(await post(await token(), { address: "eve@example.com" })).toBe(204);
    expect(await post(await token(), { body: "{" })).toBe(204);
    expect(notified).not.toHaveBeenCalled();
  });

  it("refuses tokens that are missing, forged or for someone else", async () => {
    const other = await generateKeyPair("RS256");
    expect(await post(undefined)).toBe(401);
    expect(await post(await token({}, { key: other.privateKey }))).toBe(401);
    expect(await post(await token({}, { audience: "https://x.test" }))).toBe(
      401,
    );
    expect(await post(await token({}, { issuer: "https://x.test" }))).toBe(401);
    expect(await post(await token({ email_verified: false }))).toBe(401);
    expect(await post(await token(), { id: "two" })).toBe(404);
    expect(notified).not.toHaveBeenCalled();
    expect(problem()).toBeNull();
  });

  const problem = () =>
    getContainer().cradle.watch.list().sources[0]?.push?.problem;

  it("shows a wrong service account until a notification from the right one", async () => {
    expect(await post(await token({ email: "x@example.com" }))).toBe(401);
    expect(problem()).toBe("account");
    expect(await post(await token())).toBe(204);
    expect(problem()).toBeNull();
  });

  it("refuses a large body", async () => {
    expect(
      await post(await token(), { body: "x".repeat(PUSH_BODY_MAX_BYTES + 1) }),
    ).toBe(413);
  });
});
