import { createHmac } from "node:crypto";

// @vitest-environment node
import { describe, expect, it } from "vite-plus/test";

import {
  checkWebhookHandler,
  type HandlerRequest,
  runWebhookHandler,
} from "@/server/webhooks/handlerRunner";

const body = new TextEncoder().encode('{"ref":"refs/heads/main"}');

function request(overrides: Partial<HandlerRequest> = {}): HandlerRequest {
  return {
    id: "r1",
    method: "POST",
    query: "?a=1",
    headers: [
      ["content-type", "application/json"],
      ["x-hub-signature-256", signature("s3cret-value")],
    ],
    body,
    ...overrides,
  };
}

function signature(secret: string) {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

const webhook = { name: "github", secret: "s3cret-value" };

const VERIFY = `
async function handle(request, webhook) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(webhook.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, request.body));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (request.headers.get("x-hub-signature-256") !== "sha256=" + hex) {
    return { wake: false, note: "bad signature" };
  }
  return { wake: true, note: "push to " + request.json().ref };
}
`;

describe("runWebhookHandler", () => {
  it("verifies an HMAC signature with crypto.subtle", async () => {
    await expect(
      runWebhookHandler(VERIFY, request(), webhook),
    ).resolves.toEqual({
      type: "wake",
      note: "push to refs/heads/main",
      response: null,
    });
    await expect(
      runWebhookHandler(
        VERIFY,
        request({
          headers: [["x-hub-signature-256", signature("other-secret")]],
        }),
        webhook,
      ),
    ).resolves.toEqual({ type: "drop", note: "bad signature", response: null });
  });

  it("gives the request fields and Web APIs", async () => {
    const source = `
      function handle(request, webhook) {
        return {
          wake: true,
          note: [
            request.id,
            request.method,
            request.query.get("a"),
            request.headers.get("Content-Type"),
            request.text().length,
            new URL("https://example.com/x").hostname,
            webhook.name,
            typeof webhook.secret,
          ].join(" "),
        };
      }
    `;

    await expect(
      runWebhookHandler(source, request(), { name: "n", secret: undefined }),
    ).resolves.toEqual({
      type: "wake",
      note: "r1 POST 1 application/json 25 example.com n undefined",
      response: null,
    });
  });

  it("has no network, timers or host access", async () => {
    const source = `
      function handle() {
        return {
          wake: true,
          note: [typeof fetch, typeof setTimeout, typeof require, typeof process].join(" "),
        };
      }
    `;

    await expect(
      runWebhookHandler(source, request(), webhook),
    ).resolves.toEqual({
      type: "wake",
      note: "undefined undefined undefined undefined",
      response: null,
    });
  });

  it("drops without a note", async () => {
    await expect(
      runWebhookHandler(
        "function handle() { return { wake: false }; }",
        request(),
        webhook,
      ),
    ).resolves.toEqual({ type: "drop", note: null, response: null });
  });

  it("reports errors, endless loops and bad results", async () => {
    const cases: [string, RegExp][] = [
      ["function handle() { throw new TypeError('boom'); }", /TypeError: boom/],
      ["function handle() { for (;;) {} }", /longer than 1000 ms/],
      ["function handle() { return 1; }", /must return an object/],
      ["function handle() { return { wake: true, note: 3 }; }", /note must/],
      ["function handle() { return new Promise(() => {}); }", /did not finish/],
      ["function handle() { return new Array(1e8).fill(1); }", /memory/],
      ["function handle( {", /SyntaxError/],
      ["const x = 1;", /function named handle/],
      [
        "function handle() { return { wake: false, response: 'ok' }; }",
        /response must be an object/,
      ],
      [
        "function handle() { return { wake: false, response: { status: 100 } }; }",
        /status must be an integer from 200 to 599/,
      ],
      [
        "function handle() { return { wake: false, response: { body: 1 } }; }",
        /body must be a string/,
      ],
      [
        "function handle() { return { wake: false, response: { body: 'x'.repeat(1024 * 1024 + 1) } }; }",
        /at most 1048576 bytes/,
      ],
      [
        "function handle() { return { wake: false, response: { headers: { 'Set-Cookie': 'a=1' } } }; }",
        /cannot set set-cookie/,
      ],
      [
        "function handle() { return { wake: false, response: { headers: { 'bad name': 'x' } } }; }",
        /invalid name or value/,
      ],
    ];

    for (const [source, message] of cases) {
      const result = await runWebhookHandler(source, request(), webhook);
      expect(result.type).toBe("error");
      expect(result.type === "error" ? result.message : "").toMatch(message);
    }
  });

  it("returns an HTTP response for verification challenges", async () => {
    const result = await runWebhookHandler(
      `function handle(request) {
        const token = request.query.get("validationToken");
        return {
          wake: false,
          response: { headers: { "Content-Type": "text/plain", "X-Hook": "1" }, body: token },
        };
      }`,
      request({ query: "?validationToken=abc%20def" }),
      webhook,
    );

    expect(result).toEqual({
      type: "drop",
      note: null,
      response: {
        status: 200,
        headers: [
          ["content-type", "text/plain"],
          ["x-hook", "1"],
        ],
        body: "abc def",
      },
    });
  });

  it("accepts response headers as pairs and a custom status", async () => {
    const result = await runWebhookHandler(
      "function handle() { return { wake: true, response: { status: 401, headers: [['x-a', '1']] } }; }",
      request(),
      webhook,
    );

    expect(result).toEqual({
      type: "wake",
      note: null,
      response: { status: 401, headers: [["x-a", "1"]], body: "" },
    });
  });

  it("cuts long notes", async () => {
    const result = await runWebhookHandler(
      "function handle() { return { wake: true, note: 'x'.repeat(5000) }; }",
      request(),
      webhook,
    );

    expect(result).toEqual({
      type: "wake",
      note: "x".repeat(1000),
      response: null,
    });
  });
});

describe("checkWebhookHandler", () => {
  it("accepts a source that defines handle", async () => {
    await expect(checkWebhookHandler(VERIFY)).resolves.toBeUndefined();
  });

  it("returns the error of an invalid source", async () => {
    await expect(checkWebhookHandler("function handle( {")).resolves.toMatch(
      /SyntaxError/,
    );
    await expect(checkWebhookHandler("let handle = 1;")).resolves.toMatch(
      /function named handle/,
    );
  });
});
