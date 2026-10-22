// @vitest-environment node
import { afterEach, describe, expect, it } from "vite-plus/test";

import { useTestDependencies } from "@/server/testUtils";
import { webhookResponse } from "@/server/webhooks/webhookResponse";

describe("webhookResponse", () => {
  const { getContainer, nukeAppState, agentSubmissions } =
    useTestDependencies();

  afterEach(async () => {
    await getContainer().cradle.webhookDelivery.whenIdle();
    nukeAppState();
    agentSubmissions.length = 0;
  });

  function create(
    overrides: {
      maxBodyBytes?: number;
      maxRequestsPerHour?: number;
      handler?: string;
    } = {},
  ) {
    const url = getContainer()
      .cradle.webhook.create({ name: "hook", purpose: "Test", ...overrides })
      ._unsafeUnwrap().webhook.url;
    return { url, token: url.split("/").at(-1) ?? "" };
  }

  function send(
    token: string,
    init: RequestInit = { method: "POST", body: '{"a":1}' },
  ) {
    return webhookResponse({
      request: new Request(`https://test.local/api/webhooks/${token}?x=1`, {
        headers: { "content-type": "application/json" },
        ...init,
      }),
      cradle: getContainer().cradle,
      token,
    });
  }

  it("stores the request without a session, responds 200 and wakes the agent", async () => {
    const { cradle } = getContainer();
    await cradle.assistant.start();
    await cradle.webhookDelivery.whenIdle();
    const { token } = create();

    const response = await send(token);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
    expect(response.headers.get("cache-control")).toBe("no-store");
    await cradle.webhookDelivery.whenIdle();
    expect(agentSubmissions).toHaveLength(1);
    expect(JSON.stringify(agentSubmissions[0]?.content)).toContain("?x=1");
  });

  it("sends the handler's response with the forced security headers", async () => {
    const { cradle } = getContainer();
    const { token } = create({
      handler: `function handle(request) {
        return {
          wake: false,
          response: {
            headers: { "content-type": "text/html", "cache-control": "max-age=60" },
            body: request.query.get("validationToken"),
          },
        };
      }`,
    });

    const response = await webhookResponse({
      request: new Request(
        `https://test.local/api/webhooks/${token}?validationToken=%3Cb%3Ehi%3C%2Fb%3E`,
        { method: "POST" },
      ),
      cradle,
      token,
    });

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<b>hi</b>");
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "text/html",
      "cache-control": "max-age=60",
      "content-security-policy": "sandbox; default-src 'none'",
      "x-content-type-options": "nosniff",
    });
    await cradle.webhookDelivery.whenIdle();
    expect(cradle.webhook.recentRequests("hook", 10)._unsafeUnwrap()).toEqual([
      expect.objectContaining({ state: "dropped" }),
    ]);
    expect(agentSubmissions).toEqual([]);
  });

  it("answers 200 ok and wakes the agent when the handler fails", async () => {
    const { cradle } = getContainer();
    await cradle.assistant.start();
    await cradle.webhookDelivery.whenIdle();
    const { token } = create({
      handler:
        "function handle() { return { wake: false, response: { status: 100 } }; }",
    });

    const response = await send(token);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
    await cradle.webhookDelivery.whenIdle();
    expect(JSON.stringify(agentSubmissions)).toContain("Handler error");
  });

  it("does not store cookies", async () => {
    const { token } = create();

    await send(token, {
      method: "POST",
      headers: {
        cookie: "session=must-not-leak; provider=value",
        "x-signature": "kept",
      },
      body: "x",
    });
    await getContainer().cradle.webhookDelivery.whenIdle();

    const request = getContainer()
      .cradle.webhook.recentRequests("hook", 1)
      ._unsafeUnwrap()[0];
    expect(request?.headers).toEqual([
      ["content-type", "text/plain;charset=UTF-8"],
      ["x-signature", "kept"],
    ]);
    expect(JSON.stringify(agentSubmissions)).not.toContain("must-not-leak");
  });

  it("accepts the usual methods", async () => {
    const { token } = create();

    for (const method of ["GET", "HEAD", "PUT", "PATCH", "DELETE"]) {
      const response = await send(
        token,
        method === "GET" || method === "HEAD"
          ? { method }
          : { method, body: "x" },
      );
      expect(response.status).toBe(200);
    }
    expect(getContainer().cradle.webhook.list()[0]?.requestCount).toBe(5);
  });

  it("returns 404 for unknown and deleted webhooks", async () => {
    const { token } = create();
    expect((await send("unknown")).status).toBe(404);

    getContainer().cradle.webhook.deleteByName("hook");

    expect((await send(token)).status).toBe(404);
  });

  it("returns 413 and 429 without storing", async () => {
    const { token } = create({ maxBodyBytes: 1024, maxRequestsPerHour: 1 });

    expect(
      (await send(token, { method: "POST", body: "x".repeat(2000) })).status,
    ).toBe(413);
    expect((await send(token)).status).toBe(200);
    const limited = await send(token);

    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(3500);
    expect(getContainer().cradle.webhook.list()[0]?.requestCount).toBe(1);
  });
});
