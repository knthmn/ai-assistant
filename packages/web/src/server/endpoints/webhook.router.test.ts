import { call } from "@orpc/server";
// @vitest-environment node
import { afterEach, describe, expect, it } from "vite-plus/test";

import type { WebhookSecretChoice } from "@/definitions/webhook.defn";
import { webhookRouter } from "@/server/endpoints/webhook.router";
import { useTestDependencies } from "@/server/testUtils";

describe("webhookRouter", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function context() {
    return {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
  }

  function create(secret: WebhookSecretChoice = "none") {
    return getContainer()
      .cradle.webhook.create({ name: "hook", purpose: "Test", secret })
      ._unsafeUnwrap().webhook;
  }

  it("lists webhooks without secrets or handlers", async () => {
    const webhook = create("generate");

    const list = await call(webhookRouter.list, undefined, context());

    expect(list).toEqual([
      {
        id: webhook.id,
        name: "hook",
        purpose: "Test",
        url: webhook.url,
        secretSource: "agent",
        secretSet: true,
        secretSetAt: expect.any(Date) as Date,
        requestCount: 0,
        lastRequestAt: null,
        createdAt: expect.any(Date) as Date,
      },
    ]);
    expect(JSON.stringify(list)).not.toContain(webhook.secret ?? "missing");
  });

  it("sets and deletes a user secret without returning it", async () => {
    const webhook = create("user");

    const updated = await call(
      webhookRouter.setSecret,
      { id: webhook.id, value: "never-shown-1" },
      context(),
    );
    expect(updated).toMatchObject({ secretSet: true });
    expect(JSON.stringify(updated)).not.toContain("never-shown-1");
    await expect(
      call(webhookRouter.deleteSecret, { id: webhook.id }, context()),
    ).resolves.toMatchObject({ secretSet: false });
  });

  it("maps errors", async () => {
    const agent = create("generate");

    await expect(
      call(
        webhookRouter.setSecret,
        { id: agent.id, value: "long-enough" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "SECRET_MANAGED_BY_AGENT", status: 409 });
    await expect(
      call(webhookRouter.setSecret, { id: agent.id, value: "x" }, context()),
    ).rejects.toMatchObject({
      code: "INVALID_WEBHOOK_SECRET",
      data: { problem: "short" },
    });
    await expect(
      call(webhookRouter.delete, { id: "missing" }, context()),
    ).rejects.toMatchObject({ code: "WEBHOOK_NOT_FOUND", status: 404 });
  });

  it("deletes a webhook", async () => {
    const webhook = create();

    await call(webhookRouter.delete, { id: webhook.id }, context());

    expect(getContainer().cradle.webhook.list()).toEqual([]);
  });

  it("rejects signed-out access", async () => {
    await expect(
      call(webhookRouter.list, undefined, {
        context: { headers: new Headers(), cradle: getContainer().cradle },
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
  });
});
