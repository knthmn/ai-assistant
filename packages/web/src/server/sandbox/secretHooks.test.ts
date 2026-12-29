// @vitest-environment node
import {
  createHttpHooks,
  type CreateHttpHooksResult,
  HttpRequestBlockedError,
} from "@earendil-works/gondolin";
import { ok } from "neverthrow";
import { describe, expect, it, vi } from "vite-plus/test";

import { type ActiveSecret, SecretRuntime } from "../secrets/SecretRuntime.ts";
import { createSecretHttpHooks } from "./secretHooks.ts";

const NOTION = `AIA_SECRET_${"1".repeat(32)}`;
const ANKI = `AIA_SECRET_${"2".repeat(32)}`;
const UNSET = `AIA_SECRET_${"3".repeat(32)}`;

function secrets(
  overrides: Partial<Record<string, Partial<ActiveSecret>>> = {},
) {
  const base: ActiveSecret[] = [
    {
      key: "notion",
      mode: "inject",
      hosts: ["api.notion.com"],
      placeholder: NOTION,
      value: "real-notion",
    },
    {
      key: "anki",
      mode: "reveal",
      hosts: [],
      placeholder: ANKI,
      value: "real-anki",
    },
    {
      key: "unset",
      mode: "inject",
      hosts: ["api.example.com"],
      placeholder: UNSET,
      value: undefined,
    },
  ];
  return base.map((secret) => ({ ...secret, ...overrides[secret.key] }));
}

function setup() {
  const runtime = new SecretRuntime();
  runtime.publish(secrets());
  const hooks = createSecretHttpHooks(
    { createHttpHooks, HttpRequestBlockedError },
    runtime,
  );
  async function send(url: string, headers: Record<string, string> = {}) {
    const result = await hooks.onRequest?.(new Request(url, { headers }));
    if (result === undefined || result instanceof Response) {
      throw new Error("expected a request");
    }
    return result;
  }
  return { runtime, hooks, send };
}

describe("createSecretHttpHooks", () => {
  it("injects a value into the header of a request to an allowed host", async () => {
    const { send } = setup();

    const request = await send("https://api.notion.com/v1/users/me", {
      authorization: `Bearer ${NOTION}`,
      "notion-token": NOTION,
    });

    expect(request.headers.get("authorization")).toBe("Bearer real-notion");
    expect(request.headers.get("notion-token")).toBe("real-notion");
  });

  it("injects into query parameters and Basic auth", async () => {
    const { send } = setup();

    const query = await send(`https://api.notion.com/search?key=${NOTION}`);
    const basic = await send("https://api.notion.com/", {
      authorization: `Basic ${Buffer.from(`user:${NOTION}`).toString("base64")}`,
    });

    expect(new URL(query.url).searchParams.get("key")).toBe("real-notion");
    expect(basic.headers.get("authorization")).toBe(
      `Basic ${Buffer.from("user:real-notion").toString("base64")}`,
    );
  });

  it.each([
    ["another host", "https://evil.example.com/", { authorization: NOTION }],
    [
      "a look-alike host",
      "https://api.notion.com.evil.example/",
      { authorization: NOTION },
    ],
    ["a subdomain", "https://x.api.notion.com/", { authorization: NOTION }],
    ["plain HTTP", "http://api.notion.com/", { authorization: NOTION }],
    [
      "Basic auth over plain HTTP",
      "http://api.notion.com/",
      {
        authorization: `Basic ${Buffer.from(`user:${NOTION}`).toString("base64")}`,
      },
    ],
    ["an unset secret", "https://api.example.com/", { authorization: UNSET }],
    [
      "a reveal placeholder",
      "https://api.notion.com/",
      { authorization: ANKI },
    ],
    [
      "an unknown placeholder",
      "https://api.notion.com/",
      { authorization: `AIA_SECRET_${"f".repeat(32)}` },
    ],
    [
      "a real value to another host",
      "https://evil.example.com/",
      { authorization: "real-notion" },
    ],
    [
      "a real value over HTTP",
      "http://api.notion.com/",
      { authorization: "real-notion" },
    ],
  ])("blocks %s", async (_, url, headers) => {
    const { hooks } = setup();

    await expect(
      Promise.resolve(hooks.onRequest?.(new Request(url, { headers }))),
    ).rejects.toBeInstanceOf(HttpRequestBlockedError);
  });

  it("leaves requests without secrets alone", async () => {
    const { send } = setup();

    const request = await send("http://example.com/?q=1", {
      accept: "text/html",
    });

    expect(request.url).toBe("http://example.com/?q=1");
    expect(request.headers.get("accept")).toBe("text/html");
  });

  it("applies new values and policies without new hooks", async () => {
    const { runtime, hooks, send } = setup();

    runtime.publish(
      secrets({
        notion: {
          value: "rotated-notion",
          hosts: ["api.notion.com", "files.notion.com"],
        },
        unset: { value: "now-set" },
      }),
    );

    expect(
      (
        await send("https://files.notion.com/", { authorization: NOTION })
      ).headers.get("authorization"),
    ).toBe("rotated-notion");
    expect(
      (
        await send("https://api.example.com/", { authorization: UNSET })
      ).headers.get("authorization"),
    ).toBe("now-set");
    await expect(
      Promise.resolve(
        hooks.onRequest?.(
          new Request("https://api.notion.com/", {
            headers: { authorization: "real-notion" },
          }),
        ),
      ),
    ).rejects.toBeInstanceOf(HttpRequestBlockedError);
  });

  it("blocks values replaced after the hooks were created", async () => {
    const runtime = new SecretRuntime();
    runtime.publish(secrets({ notion: { value: undefined } }));
    const hooks = createSecretHttpHooks(
      { createHttpHooks, HttpRequestBlockedError },
      runtime,
    );
    runtime.publish(secrets({ notion: { value: "first-notion" } }));
    runtime.publish(secrets({ notion: { value: "second-notion" } }));

    for (const url of ["https://api.notion.com/", "https://other.example/"]) {
      await expect(
        Promise.resolve(
          hooks.onRequest?.(
            new Request(url, { headers: { authorization: "first-notion" } }),
          ),
        ),
      ).rejects.toBeInstanceOf(HttpRequestBlockedError);
    }
  });

  it("lets a value move to another inject secret", async () => {
    const { runtime, hooks } = setup();

    runtime.publish([
      ...secrets({ notion: { value: undefined } }),
      {
        key: "copy",
        mode: "inject",
        hosts: ["api.copy.example"],
        placeholder: `AIA_SECRET_${"4".repeat(32)}`,
        value: "real-notion",
      },
    ]);

    const request = await hooks.onRequest?.(
      new Request("https://api.copy.example/", {
        headers: { authorization: "real-notion" },
      }),
    );
    expect(request).toBeInstanceOf(Request);
  });

  it("stops injecting a value that was deleted or switched to reveal", async () => {
    const { runtime, hooks } = setup();

    runtime.publish(secrets({ notion: { mode: "reveal", hosts: [] } }));

    await expect(
      Promise.resolve(
        hooks.onRequest?.(
          new Request("https://api.notion.com/", {
            headers: { authorization: NOTION },
          }),
        ),
      ),
    ).rejects.toBeInstanceOf(HttpRequestBlockedError);
    const revealed = await hooks.onRequest?.(
      new Request("https://api.notion.com/", {
        headers: { authorization: "real-notion" },
      }),
    );
    expect(revealed).toBeInstanceOf(Request);
  });

  it("refreshes OAuth placeholders only after validating the destination", async () => {
    const runtime = new SecretRuntime();
    const oauth = {
      key: "oauth:mail/1",
      mode: "inject" as const,
      hosts: ["*.example.com"],
      placeholder: `AIA_SECRET_${"5".repeat(32)}`,
      value: "old-access-token",
      oauth: { accountId: "account-1", allowReveal: true },
    };
    runtime.publish([oauth], "oauth");
    const resolver = vi.fn(() => {
      runtime.publish([{ ...oauth, value: "fresh-access-token" }], "oauth");
      return Promise.resolve(ok(undefined));
    });
    runtime.setOAuthResolver(resolver);
    const hooks = createSecretHttpHooks(
      { createHttpHooks, HttpRequestBlockedError },
      runtime,
    );

    await expect(
      Promise.resolve(
        hooks.onRequest?.(
          new Request("https://example.com/", {
            headers: { authorization: oauth.placeholder },
          }),
        ),
      ),
    ).rejects.toBeInstanceOf(HttpRequestBlockedError);
    await expect(
      Promise.resolve(
        hooks.onRequest?.(
          new Request("http://api.example.com/", {
            headers: { authorization: oauth.placeholder },
          }),
        ),
      ),
    ).rejects.toBeInstanceOf(HttpRequestBlockedError);
    expect(resolver).not.toHaveBeenCalled();

    const request = await hooks.onRequest?.(
      new Request("https://nested.api.example.com/", {
        headers: { authorization: oauth.placeholder },
      }),
    );
    expect(request).toBeInstanceOf(Request);
    expect((request as Request).headers.get("authorization")).toBe(
      "fresh-access-token",
    );
    expect(resolver).toHaveBeenCalledWith("oauth:mail/1", false);
  });

  it("rechecks OAuth destination policy after refresh", async () => {
    const runtime = new SecretRuntime();
    const oauth = {
      key: "oauth:mail/1",
      mode: "inject" as const,
      hosts: ["api.example.com"],
      placeholder: `AIA_SECRET_${"5".repeat(32)}`,
      value: "access-token",
      oauth: { accountId: "account-1", allowReveal: true },
    };
    runtime.publish([oauth], "oauth");
    runtime.setOAuthResolver(() => {
      runtime.publish([{ ...oauth, hosts: ["other.example.com"] }], "oauth");
      return Promise.resolve(ok(undefined));
    });
    const permissive = (): CreateHttpHooksResult => ({
      httpHooks: { onRequest: (request) => request },
      env: {},
      allowedHosts: [],
      secretManager: {
        updateSecret: () => {},
      } as unknown as CreateHttpHooksResult["secretManager"],
    });
    const hooks = createSecretHttpHooks(
      { createHttpHooks: permissive, HttpRequestBlockedError },
      runtime,
    );

    await expect(
      Promise.resolve(
        hooks.onRequest?.(
          new Request("https://api.example.com/", {
            headers: { authorization: oauth.placeholder },
          }),
        ),
      ),
    ).rejects.toThrow("the OAuth account is not approved for this host");
  });

  it("keeps reveal-capable OAuth values restricted to their hosts and HTTPS", async () => {
    const runtime = new SecretRuntime();
    const oauth = {
      key: "oauth:mail/1",
      mode: "inject" as const,
      hosts: ["api.example.com"],
      placeholder: `AIA_SECRET_${"5".repeat(32)}`,
      value: "access-token",
      oauth: { accountId: "account-1", allowReveal: true },
    };
    runtime.publish([oauth], "oauth");
    runtime.setOAuthResolver(() => Promise.resolve(ok(undefined)));
    const hooks = createSecretHttpHooks(
      { createHttpHooks, HttpRequestBlockedError },
      runtime,
    );
    async function blocked(url: string, value: string) {
      await expect(
        Promise.resolve(
          hooks.onRequest?.(
            new Request(url, { headers: { "x-access-token": value } }),
          ),
        ),
      ).rejects.toBeInstanceOf(HttpRequestBlockedError);
    }

    const injected = await hooks.onRequest?.(
      new Request("https://api.example.com/", {
        headers: { "x-access-token": oauth.placeholder },
      }),
    );
    expect((injected as Request).headers.get("x-access-token")).toBe(
      "access-token",
    );
    await blocked("https://evil.example/", "access-token");
    await blocked("http://evil.example/", "access-token");
    await blocked("http://api.example.com/", "access-token");

    runtime.publish([{ ...oauth, value: "rotated-access-token" }], "oauth");
    await blocked("https://evil.example/", "access-token");
    await blocked("https://api.example.com/", "access-token");
    await blocked("https://evil.example/", "rotated-access-token");
    await blocked("https://evil.example/", oauth.placeholder);
  });

  it("keeps Outlook upload sessions out of commands, including after disconnect", async () => {
    const { runtime, hooks, send } = setup();
    const binding = {
      key: "connection:outlook/1",
      mode: "inject" as const,
      hosts: ["graph.microsoft.com"],
      value: "example-token",
      placeholder: `AIA_SECRET_${"7".repeat(32)}`,
      oauth: { accountId: "example", allowReveal: false },
    };
    runtime.publish([binding], "oauth");
    runtime.setOAuthResolver(() => Promise.resolve(ok(undefined)));
    const headers = { authorization: `Bearer ${binding.placeholder}` };
    const graph = "https://graph.microsoft.com/v1.0";
    expect(
      (await send(`${graph}/me/messages`, headers)).headers.get(
        "authorization",
      ),
    ).toBe("Bearer example-token");
    for (const path of [
      "/me/messages/a/attachments/createUploadSession",
      "/me/events/b/attachments/%43reateuploadsession",
      "/$batch",
      "/%24batch",
    ]) {
      await expect(
        hooks.onRequest?.(
          new Request(graph + path, { method: "POST", headers }),
        ),
      ).rejects.toBeInstanceOf(HttpRequestBlockedError);
    }
    runtime.publish([], "oauth");
    await expect(
      hooks.onRequest?.(
        new Request("https://outlook.office.com/upload?ticket=synthetic", {
          method: "PUT",
          headers: { "Content-Range": "bytes 0-2/3" },
          body: new Uint8Array([1, 2, 3]),
        }),
      ),
    ).rejects.toBeInstanceOf(HttpRequestBlockedError);
    for (const url of [
      "https://outlook.office.com/api/v2.0/AttachmentSessions('a')",
      "https://outlook.office.com/upload?authtoken=example",
    ]) {
      await expect(
        hooks.onRequest?.(new Request(url, { method: "PUT" })),
      ).rejects.toBeInstanceOf(HttpRequestBlockedError);
    }
  });
  it("blocks command requests from a disabled connection even after the same account is re-enabled", async () => {
    const { runtime, send } = setup();
    const binding = {
      key: "connection:google/1",
      mode: "inject" as const,
      hosts: ["gmail.googleapis.com", "www.googleapis.com"],
      value: "test-access-token",
      placeholder: `AIA_SECRET_${"7".repeat(32)}`,
      oauth: { accountId: "example", allowReveal: false },
    };
    runtime.publish([binding], "oauth");
    runtime.setOAuthResolver(() => Promise.resolve(ok(undefined)));
    const headers = { authorization: `Bearer ${binding.placeholder}` };
    const url = "https://gmail.googleapis.com/";
    expect((await send(url, headers)).headers.get("authorization")).toBe(
      "Bearer test-access-token",
    );
    for (const destination of [
      "http://gmail.googleapis.com/",
      "https://gmail.googleapis.com:8443/",
      "https://example.com/",
    ])
      await expect(send(destination, headers)).rejects.toBeInstanceOf(
        HttpRequestBlockedError,
      );
    runtime.publish([], "oauth");
    await expect(send(url, headers)).rejects.toBeInstanceOf(
      HttpRequestBlockedError,
    );
    runtime.publish(
      [{ ...binding, placeholder: `AIA_SECRET_${"8".repeat(32)}` }],
      "oauth",
    );
    await expect(send(url, headers)).rejects.toBeInstanceOf(
      HttpRequestBlockedError,
    );
  });
  it("keeps deleted placeholders and values blocked across source rebuilds", async () => {
    const runtime = new SecretRuntime();
    const oauth = {
      key: "oauth:mail/1",
      mode: "inject" as const,
      hosts: ["api.example.com"],
      placeholder: `AIA_SECRET_${"5".repeat(32)}`,
      value: "access-token",
      oauth: { accountId: "account-1", allowReveal: false },
    };
    runtime.publish(secrets());
    runtime.publish([oauth], "oauth");
    const hooks = createSecretHttpHooks(
      { createHttpHooks, HttpRequestBlockedError },
      runtime,
    );
    runtime.publish([], "oauth");
    runtime.publish(secrets({ notion: { value: "rotated-notion" } }));

    for (const authorization of [oauth.placeholder, "access-token"]) {
      await expect(
        Promise.resolve(
          hooks.onRequest?.(
            new Request("https://api.example.com/", {
              headers: { authorization },
            }),
          ),
        ),
      ).rejects.toBeInstanceOf(HttpRequestBlockedError);
    }
    const ordinary = await hooks.onRequest?.(
      new Request("https://api.notion.com/", {
        headers: { authorization: NOTION },
      }),
    );
    expect((ordinary as Request).headers.get("authorization")).toBe(
      "rotated-notion",
    );
  });

  it("keeps the default block of internal addresses", async () => {
    const { hooks } = setup();

    await expect(
      Promise.resolve(
        hooks.isIpAllowed?.({
          hostname: "metadata",
          ip: "169.254.169.254",
          family: 4,
          port: 80,
          protocol: "http",
        }),
      ),
    ).resolves.toBe(false);
    await expect(
      Promise.resolve(
        hooks.isIpAllowed?.({
          hostname: "example.com",
          ip: "93.184.216.34",
          family: 4,
          port: 443,
          protocol: "https",
        }),
      ),
    ).resolves.toBe(true);
  });

  it("allows internal addresses for the allowed internal hosts after a secret change", async () => {
    const runtime = new SecretRuntime();
    runtime.publish(secrets());
    const hooks = createSecretHttpHooks(
      { createHttpHooks, HttpRequestBlockedError },
      runtime,
      ["vault.example"],
    );
    const allowed = (hostname: string) =>
      Promise.resolve(
        hooks.isIpAllowed?.({
          hostname,
          ip: "100.64.0.2",
          family: 4,
          port: 443,
          protocol: "https",
        }),
      );

    await expect(allowed("vault.example")).resolves.toBe(true);
    await expect(allowed("other.example")).resolves.toBe(false);
    runtime.publish(secrets({ notion: { value: "rotated-notion" } }));
    await expect(allowed("vault.example")).resolves.toBe(true);
    await expect(allowed("other.example")).resolves.toBe(false);
  });
});
