// @vitest-environment node
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { webhookRequestTable } from "@/server/database/webhook.schema";
import {
  WEBHOOK_RATE_WINDOW_MS,
  WEBHOOK_RETENTION_MS,
  WEBHOOK_UPLOADS_PER_WEBHOOK_MAX,
  type WebhookReceiveInput,
} from "@/server/services/WebhookService";
import { useTestDependencies } from "@/server/testUtils";

async function* chunks(...parts: string[]) {
  await Promise.resolve();
  for (const part of parts) yield new TextEncoder().encode(part);
}

describe("WebhookService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    vi.useRealTimers();
    nukeAppState();
  });

  function service() {
    return getContainer().cradle.webhook;
  }

  function create(overrides: Record<string, unknown> = {}) {
    return service()
      .create({ name: "github", purpose: "Pushes to main", ...overrides })
      ._unsafeUnwrap().webhook;
  }

  function tokenOf(url: string) {
    return url.split("/").at(-1) ?? "";
  }

  function receive(url: string, overrides: Partial<WebhookReceiveInput> = {}) {
    return service().receive({
      token: tokenOf(url),
      method: "POST",
      query: "?a=1",
      headers: [["content-type", "application/json"]],
      contentLength: undefined,
      body: chunks('{"ok":', "true}"),
      ...overrides,
    });
  }

  it("creates a webhook with an unguessable URL on the app origin", () => {
    const webhook = create();

    expect(webhook).toMatchObject({
      name: "github",
      purpose: "Pushes to main",
      secretSource: "none",
      secretSet: false,
      requestCount: 0,
      lastRequestAt: null,
      maxBodyBytes: 1024 * 1024,
      maxRequestsPerHour: 60,
      handler: "",
    });
    expect(webhook.url).toMatch(
      /^https:\/\/test\.local\/api\/webhooks\/[A-Za-z0-9_-]{43}$/,
    );
    expect(service().list()).toEqual([
      expect.objectContaining({ name: "github", url: webhook.url }),
    ]);
  });

  it("rejects duplicate names and invalid settings", () => {
    create();

    expect(
      service().create({ name: "github", purpose: "x" })._unsafeUnwrapErr(),
    ).toEqual({ type: "WEBHOOK_NAME_TAKEN" });
    for (const input of [
      { name: "Bad Name", purpose: "x" },
      { name: "b", purpose: " " },
      { name: "b", purpose: "x", maxBodyBytes: 10 },
      { name: "b", purpose: "x", maxRequestsPerHour: 0 },
      { name: "b", purpose: "x", secretValue: "short" },
      {
        name: "b",
        purpose: "x",
        secret: "user" as const,
        secretValue: "long-enough",
      },
    ]) {
      expect(service().create(input)._unsafeUnwrapErr().type).toBe(
        "INVALID_WEBHOOK",
      );
    }
  });

  it("generates or records an agent secret and shows it only to the agent", () => {
    const created = service()
      .create({ name: "a", purpose: "x", secret: "generate" })
      ._unsafeUnwrap();
    const recorded = create({ name: "b", secretValue: "whsec_provider" });

    expect(created.generatedSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(created.webhook.secret).toBe(created.generatedSecret);
    expect(recorded).toMatchObject({
      secretSource: "agent",
      secret: "whsec_provider",
    });
    expect(JSON.stringify(service().list())).not.toContain("whsec_provider");
    expect(service().targetByName("b")?.secret).toBe("whsec_provider");
  });

  it("lets the user set and delete a user secret, but not an agent secret", () => {
    const user = create({ name: "a", secret: "user" });
    const agent = create({ name: "b", secret: "generate" });

    expect(
      service()
        .setUserSecret({ id: user.id, value: "from-provider" })
        ._unsafeUnwrap(),
    ).toMatchObject({ secretSource: "user", secretSet: true });
    expect(service().targetByName("a")?.secret).toBe("from-provider");
    expect(
      service()
        .setUserSecret({ id: user.id, value: "short" })
        ._unsafeUnwrapErr(),
    ).toEqual({ type: "INVALID_WEBHOOK_SECRET", data: { problem: "short" } });
    expect(
      service()
        .setUserSecret({ id: agent.id, value: "from-provider" })
        ._unsafeUnwrapErr(),
    ).toEqual({ type: "SECRET_MANAGED_BY_AGENT" });
    expect(
      service().deleteUserSecret({ id: user.id })._unsafeUnwrap(),
    ).toMatchObject({ secretSet: false, secretSetAt: null });
  });

  it("keeps a user secret when the agent repeats secret user", () => {
    const webhook = create({ secret: "user" });
    service().setUserSecret({ id: webhook.id, value: "from-provider" });

    service().update({ name: "github", secret: "user", purpose: "New" });

    expect(service().targetByName("github")).toMatchObject({
      purpose: "New",
      secret: "from-provider",
    });
  });

  it("updates the handler, limits and secret", () => {
    create({ handler: "function handle() {}" });

    const updated = service()
      .update({ name: "github", handler: "", maxRequestsPerHour: 5 })
      ._unsafeUnwrap().webhook;

    expect(updated).toMatchObject({ handler: "", maxRequestsPerHour: 5 });
    expect(service().update({ name: "missing" })._unsafeUnwrapErr()).toEqual({
      type: "WEBHOOK_NOT_FOUND",
    });
  });

  it("stores a request and counts it", async () => {
    const webhook = create();

    const outcome = await receive(webhook.url);

    expect(outcome.isOk()).toBe(true);
    const id = outcome._unsafeUnwrap().requestId;
    const stored = service().request(id);
    expect(stored).toMatchObject({
      webhookId: webhook.id,
      method: "POST",
      query: "?a=1",
      headers: [["content-type", "application/json"]],
      bodySize: 11,
      state: "pending",
    });
    expect(new TextDecoder().decode(stored?.body)).toBe('{"ok":true}');
    expect(service().list()[0]).toMatchObject({
      requestCount: 1,
      lastRequestAt: expect.any(Date) as Date,
    });
    expect(service().nextUnfinished()?.id).toBe(id);
  });

  it("returns not_found for unknown and deleted webhooks", async () => {
    const webhook = create();

    await expect(
      service().receive({
        token: "unknown",
        method: "POST",
        query: "",
        headers: [],
        contentLength: undefined,
        body: null,
      }),
    ).resolves.toEqual(
      expect.objectContaining({ error: { type: "WEBHOOK_NOT_FOUND" } }),
    );
    service().delete({ id: webhook.id });
    await expect(receive(webhook.url)).resolves.toEqual(
      expect.objectContaining({ error: { type: "WEBHOOK_NOT_FOUND" } }),
    );
  });

  it("rejects large bodies by Content-Length and by streamed size without storing them", async () => {
    const webhook = create({ maxBodyBytes: 1024 });

    await expect(
      receive(webhook.url, { contentLength: 2048 }),
    ).resolves.toEqual(
      expect.objectContaining({ error: { type: "BODY_TOO_LARGE" } }),
    );
    await expect(
      receive(webhook.url, { body: chunks("x".repeat(600), "y".repeat(600)) }),
    ).resolves.toEqual(
      expect.objectContaining({ error: { type: "BODY_TOO_LARGE" } }),
    );
    expect(service().list()[0]?.requestCount).toBe(0);
    expect(service().nextUnfinished()).toBeUndefined();
  });

  it("bounds concurrent body uploads before they allocate the full bodies", async () => {
    const webhook = create({ maxRequestsPerHour: 1, maxBodyBytes: 1024 });
    const gate = Promise.withResolvers<undefined>();
    const body = async function* () {
      await gate.promise;
      yield new Uint8Array(1024);
    };

    const first = receive(webhook.url, { body: body() });
    await Promise.resolve();
    const blocked = await Promise.all([
      receive(webhook.url, { body: body() }),
      receive(webhook.url, { body: body() }),
      receive(webhook.url, { body: body() }),
    ]);

    expect(blocked.map((result) => result._unsafeUnwrapErr().type)).toEqual([
      "RATE_LIMITED",
      "RATE_LIMITED",
      "RATE_LIMITED",
    ]);
    gate.resolve(undefined);
    expect((await first).isOk()).toBe(true);
  });

  it("allows at most four uploads at once, with a short retry", async () => {
    const webhook = create({ maxBodyBytes: 1024 });
    const gate = Promise.withResolvers<undefined>();
    const body = async function* () {
      await gate.promise;
      yield new Uint8Array(10);
    };

    const held = Array.from({ length: WEBHOOK_UPLOADS_PER_WEBHOOK_MAX }, () =>
      receive(webhook.url, { body: body() }),
    );
    await Promise.resolve();
    const fifth = await receive(webhook.url, { body: body() });

    expect(fifth._unsafeUnwrapErr()).toEqual({
      type: "RATE_LIMITED",
      data: { retryAfterSeconds: 1 },
    });
    gate.resolve(undefined);
    for (const result of await Promise.all(held)) {
      expect(result.isOk()).toBe(true);
    }
    expect((await receive(webhook.url)).isOk()).toBe(true);
  });

  it("rate limits per rolling hour without storing rejected requests", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    const webhook = create({ maxRequestsPerHour: 2 });

    await receive(webhook.url);
    vi.setSystemTime(new Date("2026-01-01T10:10:00Z"));
    await receive(webhook.url);
    const limited = await receive(webhook.url);

    expect(limited._unsafeUnwrapErr()).toEqual({
      type: "RATE_LIMITED",
      data: { retryAfterSeconds: 3000 },
    });
    expect(service().list()[0]?.requestCount).toBe(2);
    vi.setSystemTime(
      new Date(
        new Date("2026-01-01T10:00:00Z").getTime() + WEBHOOK_RATE_WINDOW_MS + 1,
      ),
    );
    expect((await receive(webhook.url)).isOk()).toBe(true);
  });

  it("deletes the requests of a deleted webhook", async () => {
    const webhook = create();
    await receive(webhook.url);

    service().deleteByName("github")._unsafeUnwrap();

    expect(
      getContainer().cradle.database.select().from(webhookRequestTable).all(),
    ).toEqual([]);
  });

  it("prunes only finished requests older than the retention", async () => {
    const webhook = create({ maxRequestsPerHour: 10 });
    const ids = [];
    for (let index = 0; index < 3; index++) {
      const outcome = await receive(webhook.url);
      ids.push(outcome._unsafeUnwrap().requestId);
    }
    const [oldDelivered = "", oldPending = "", recent = ""] = ids;
    service().markDelivered(oldDelivered);
    service().markDelivered(recent);
    const old = new Date(Date.now() - WEBHOOK_RETENTION_MS - 1000);
    const { database } = getContainer().cradle;
    for (const id of [oldDelivered, oldPending]) {
      database
        .update(webhookRequestTable)
        .set({ receivedAt: old })
        .where(eq(webhookRequestTable.id, id))
        .run();
    }

    expect(service().prune(new Date(), 1000)).toBe(1);
    expect(service().prune(new Date(), 1000)).toBe(0);

    expect(service().request(oldDelivered)).toBeUndefined();
    expect(service().request(oldPending)).toBeDefined();
    expect(service().request(recent)).toBeDefined();
    expect(service().list()[0]?.requestCount).toBe(3);
  });

  it("prunes in batches", async () => {
    const webhook = create({ maxRequestsPerHour: 10 });
    const { database } = getContainer().cradle;
    for (let index = 0; index < 3; index++) {
      const requestId = (await receive(webhook.url))._unsafeUnwrap().requestId;
      service().markDelivered(requestId);
    }
    database
      .update(webhookRequestTable)
      .set({ receivedAt: new Date(Date.now() - WEBHOOK_RETENTION_MS - 1000) })
      .where(eq(webhookRequestTable.webhookId, webhook.id))
      .run();

    expect(service().prune(new Date(), 2)).toBe(2);
    expect(service().prune(new Date(), 2)).toBe(1);
    expect(service().prune(new Date(), 2)).toBe(0);
  });

  it("moves requests through their states", async () => {
    const webhook = create();
    const first = await receive(webhook.url);
    const second = await receive(webhook.url);
    const firstId = first._unsafeUnwrap().requestId;
    const secondId = second._unsafeUnwrap().requestId;

    service().markQueued(firstId, { note: "n", handlerError: null });
    expect(service().nextUnfinished()).toMatchObject({
      id: firstId,
      state: "queued",
      note: "n",
    });
    service().markDelivered(firstId);
    service().markDropped(secondId, "bad signature");

    expect(service().nextUnfinished()).toBeUndefined();
    expect(service().recentRequests("github", 10)._unsafeUnwrap()).toEqual([
      expect.objectContaining({ id: secondId, state: "dropped" }),
      expect.objectContaining({ id: firstId, state: "delivered" }),
    ]);
  });
});
