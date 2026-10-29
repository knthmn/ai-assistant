// @vitest-environment node

import { pino } from "pino";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createWebPushSender } from "@/server/push/PushSender";

const mocks = vi.hoisted(() => {
  class WebPushError extends Error {
    constructor(public statusCode: number) {
      super(`status ${String(statusCode)}`);
    }
  }
  return { sendNotification: vi.fn(), WebPushError };
});

vi.mock("web-push", () => ({
  default: { sendNotification: mocks.sendNotification },
  WebPushError: mocks.WebPushError,
}));

const target = {
  endpoint: "https://push.example/send/secret-token",
  keys: { p256dh: "key", auth: "auth" },
};

const payload = {
  title: "AI Assistant",
  body: "Hello",
  tag: "message-1",
  url: "/",
  silent: false,
};

describe("createWebPushSender", () => {
  const logger = pino({ level: "silent" });
  const send = createWebPushSender({
    keys: { publicKey: "public", privateKey: "private" },
    subject: "https://assistant.example",
    logger,
  });

  beforeEach(() => {
    mocks.sendNotification.mockReset();
  });

  it.each(["normal", "high"] as const)(
    "sends with VAPID details, a TTL and %s urgency",
    async (urgency) => {
      mocks.sendNotification.mockResolvedValue({ statusCode: 201 });

      await expect(send(target, payload, { urgency })).resolves.toBe("sent");

      expect(mocks.sendNotification).toHaveBeenCalledWith(
        target,
        JSON.stringify(payload),
        {
          vapidDetails: {
            subject: "https://assistant.example",
            publicKey: "public",
            privateKey: "private",
          },
          TTL: 24 * 60 * 60,
          urgency,
          timeout: 10_000,
        },
      );
    },
  );

  it.each([404, 410])("reports status %i as gone", async (status) => {
    mocks.sendNotification.mockRejectedValue(new mocks.WebPushError(status));

    await expect(send(target, payload, { urgency: "high" })).resolves.toBe(
      "gone",
    );
  });

  it.each([
    ["a server error", new mocks.WebPushError(500)],
    ["a rejected key", new mocks.WebPushError(403)],
    ["a network error", new Error("ECONNRESET")],
  ])("reports %s as failed and logs only the host", async (_, error) => {
    mocks.sendNotification.mockRejectedValue(error);
    const warn = vi.spyOn(logger, "warn");

    await expect(send(target, payload, { urgency: "high" })).resolves.toBe(
      "failed",
    );

    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret-token");
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ host: "push.example" });
    warn.mockRestore();
  });

  it("fails a device without keys and does not send", async () => {
    await expect(
      send({ ...target, keys: null }, payload, { urgency: "high" }),
    ).resolves.toBe("failed");
    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });
});
