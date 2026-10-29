// @vitest-environment node

import { eq } from "drizzle-orm";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { MessageLevel } from "@/definitions/message.defn";
import type { PushPayload } from "@/definitions/push.defn";
import { createSession, hashToken } from "@/server/auth/tokens";
import { sessionTable } from "@/server/database/auth.schema";
import type {
  PushSendOptions,
  PushSendResult,
  PushTarget,
} from "@/server/push/PushSender";
import { useTestDependencies } from "@/server/testUtils";

const CHROME_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

describe("PushService", () => {
  const sender =
    vi.fn<
      (
        target: PushTarget,
        payload: PushPayload,
        options: PushSendOptions,
      ) => Promise<PushSendResult>
    >();
  const fcmSender = vi.fn<typeof sender>();
  const { getContainer, nukeAppState } = useTestDependencies({
    pushSenders: { webpush: sender, fcm: fcmSender },
  });

  beforeEach(() => {
    sender.mockReset();
    sender.mockResolvedValue("sent");
    fcmSender.mockReset();
    fcmSender.mockResolvedValue("sent");
  });

  afterEach(() => {
    nukeAppState();
  });

  function newSession() {
    return hashToken(createSession(getContainer().cradle.database));
  }

  function subscribe(
    sessionId: string,
    endpoint = `https://push.example/${sessionId}`,
  ) {
    return getContainer().cradle.push.subscribe(
      sessionId,
      {
        endpoint,
        keys: { p256dh: "p256dh-key", auth: "auth-key" },
        locale: "en",
      },
      CHROME_MAC,
    );
  }

  function sentPayloads(): PushPayload[] {
    return sender.mock.calls.map(([, payload]) => payload);
  }

  function appendAssistant(
    text: string,
    sourceId?: string,
    level: MessageLevel = "normal",
  ) {
    return getContainer().cradle.message.append({
      author: "assistant",
      level,
      text,
      ...(sourceId === undefined ? {} : { sourceId }),
    });
  }

  it("stores one device per session with its browser and system", () => {
    const session = newSession();
    subscribe(session, "https://push.example/old");
    const device = subscribe(session, "https://push.example/new");

    expect(getContainer().cradle.push.list(session)).toEqual([
      {
        id: device.id,
        browser: "Chrome",
        system: "macOS",
        showContent: false,
        createdAt: expect.any(Date) as Date,
        lastSentAt: null,
        current: true,
      },
    ]);
  });

  it("moves an endpoint to the session that subscribes it", () => {
    const first = newSession();
    const second = newSession();
    subscribe(first, "https://push.example/shared");
    subscribe(second, "https://push.example/shared");

    expect(
      getContainer()
        .cradle.push.list(second)
        .map((device) => device.current),
    ).toEqual([true]);
  });

  it("marks only the device of the session as current", () => {
    const mine = newSession();
    const other = newSession();
    const device = subscribe(mine);
    subscribe(other);

    const devices = getContainer().cradle.push.list(mine);

    expect(devices).toHaveLength(2);
    expect(
      devices.filter((entry) => entry.current).map((entry) => entry.id),
    ).toEqual([device.id]);
  });

  it("removes the device when its session ends", () => {
    const session = newSession();
    subscribe(session);

    getContainer()
      .cradle.database.delete(sessionTable)
      .where(eq(sessionTable.id, session))
      .run();

    expect(getContainer().cradle.push.list(session)).toEqual([]);
  });

  function expire(sessionId: string) {
    getContainer()
      .cradle.database.update(sessionTable)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessionTable.id, sessionId))
      .run();
  }

  it("does not notify devices of expired sessions", async () => {
    const expired = newSession();
    subscribe(expired, "https://push.example/expired");
    subscribe(newSession(), "https://push.example/active");
    expire(expired);

    appendAssistant("Reply");

    await expect.poll(() => sender.mock.calls.length).toBe(1);
    expect(sender.mock.calls[0]?.[0].endpoint).toBe(
      "https://push.example/active",
    );
  });

  it("does not list devices of expired sessions", () => {
    const expired = newSession();
    const active = newSession();
    subscribe(expired);
    subscribe(active);
    expire(expired);

    expect(getContainer().cradle.push.list(active)).toHaveLength(1);
  });

  it("does not send a test to a device of an expired session", async () => {
    const expired = newSession();
    subscribe(expired);
    expire(expired);

    expect(
      (await getContainer().cradle.push.sendTest(expired))._unsafeUnwrapErr(),
    ).toEqual({ type: "PUSH_DEVICE_NOT_FOUND" });
    expect(sender).not.toHaveBeenCalled();
  });

  it("changes only the device of the own session", () => {
    const mine = newSession();
    const other = subscribe(newSession());
    subscribe(mine);

    expect(
      getContainer()
        .cradle.push.update(mine, { id: other.id, showContent: true })
        ._unsafeUnwrapErr(),
    ).toEqual({ type: "PUSH_DEVICE_NOT_FOUND" });
  });

  it("logs a failed device and still sends to the others", async () => {
    subscribe(newSession(), "https://push.example/broken");
    subscribe(newSession(), "https://push.example/working");
    sender.mockImplementation((target) =>
      target.endpoint.endsWith("broken")
        ? Promise.reject(new Error("boom"))
        : Promise.resolve("sent"),
    );
    const error = vi.spyOn(getContainer().cradle.logger, "error");

    appendAssistant("Reply");

    await expect.poll(() => error.mock.calls.length).toBe(1);
    expect(sender).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it("uses the localized fallback for a message without visible text", async () => {
    const session = newSession();
    const device = subscribe(session);
    getContainer().cradle.push.update(session, {
      id: device.id,
      showContent: true,
    });

    appendAssistant(" \n ");

    await expect.poll(() => sender.mock.calls.length).toBe(1);
    expect(sentPayloads()[0]?.body).toBe("New message");
  });

  it("updates and deletes a device", () => {
    const session = newSession();
    const device = subscribe(session);
    const { push } = getContainer().cradle;

    expect(
      push
        .update(session, { id: device.id, showContent: true })
        ._unsafeUnwrap(),
    ).toMatchObject({ showContent: true });
    expect(push.delete(device.id).isOk()).toBe(true);
    expect(push.delete(device.id)._unsafeUnwrapErr()).toEqual({
      type: "PUSH_DEVICE_NOT_FOUND",
    });
    expect(
      push
        .update(session, { id: device.id, showContent: true })
        ._unsafeUnwrapErr(),
    ).toEqual({ type: "PUSH_DEVICE_NOT_FOUND" });
  });

  it("notifies every device of a new assistant message without content", async () => {
    subscribe(newSession());
    subscribe(newSession());

    const message = appendAssistant("The report is ready");

    await expect.poll(() => sender.mock.calls.length).toBe(2);
    expect(sentPayloads()).toEqual([
      {
        title: "AI Assistant",
        body: "New message",
        tag: message.id,
        url: `/?message=${message.id}`,
        silent: true,
      },
      {
        title: "AI Assistant",
        body: "New message",
        tag: message.id,
        url: `/?message=${message.id}`,
        silent: true,
      },
    ]);
    expect(sender.mock.calls[0]?.[0]).toMatchObject({
      keys: { p256dh: "p256dh-key", auth: "auth-key" },
    });
    expect(sender.mock.calls.map(([, , options]) => options)).toEqual([
      { urgency: "normal" },
      { urgency: "normal" },
    ]);
  });

  it("sends attention messages with high urgency and sound enabled", async () => {
    subscribe(newSession());

    appendAssistant("Needs your decision", undefined, "attention");

    await expect.poll(() => sender.mock.calls.length).toBe(1);
    expect(sentPayloads()[0]).toMatchObject({ silent: false });
    expect(sender.mock.calls[0]?.[2]).toEqual({ urgency: "high" });
  });

  it.each(["normal", "attention"] as const)(
    "shows collapsed and shortened content for a %s message when allowed",
    async (level) => {
      const session = newSession();
      const device = subscribe(session);
      getContainer().cradle.push.update(session, {
        id: device.id,
        showContent: true,
      });

      appendAssistant(
        `Line one\n\n  line   two ${"x".repeat(600)}`,
        undefined,
        level,
      );

      await expect.poll(() => sender.mock.calls.length).toBe(1);
      const body = sentPayloads()[0]?.body ?? "";
      expect(body.startsWith("Line one line two xxx")).toBe(true);
      expect(body).toHaveLength(500);
      expect(body.endsWith("…")).toBe(true);
    },
  );

  it("does not notify for user messages or replayed replies", async () => {
    subscribe(newSession());
    const { message } = getContainer().cradle;

    message.append({ author: "user", level: "normal", text: "Hello" });
    appendAssistant("Reply", "source-1");
    await expect.poll(() => sender.mock.calls.length).toBe(1);
    appendAssistant("Reply", "source-1");
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(sender).toHaveBeenCalledTimes(1);
  });

  it.each(["normal", "attention"] as const)(
    "does not notify for a %s message while a chat is open",
    async (level) => {
      subscribe(newSession());
      const leave = getContainer().cradle.chatPresence.enter();

      appendAssistant("Reply", undefined, level);
      await new Promise((resolve) => setTimeout(resolve, 20));
      leave();

      expect(sender).not.toHaveBeenCalled();
    },
  );

  it("records the send time and drops gone devices", async () => {
    const kept = newSession();
    const gone = newSession();
    subscribe(kept, "https://push.example/kept");
    subscribe(gone, "https://push.example/gone");
    sender.mockImplementation((target) =>
      Promise.resolve(target.endpoint.endsWith("gone") ? "gone" : "sent"),
    );

    appendAssistant("Reply");

    await expect
      .poll(() => getContainer().cradle.push.list(kept))
      .toEqual([
        expect.objectContaining({ lastSentAt: expect.any(Date) as Date }),
      ]);
  });

  it("keeps a device after a failed send", async () => {
    const session = newSession();
    subscribe(session);
    sender.mockResolvedValue("failed");

    appendAssistant("Reply");

    await expect.poll(() => sender.mock.calls.length).toBe(1);
    expect(getContainer().cradle.push.list(session)).toEqual([
      expect.objectContaining({ lastSentAt: null }),
    ]);
  });

  it("sends a test notification to this device even while a chat is open", async () => {
    const session = newSession();
    subscribe(session);
    subscribe(newSession());
    const leave = getContainer().cradle.chatPresence.enter();

    const result = await getContainer().cradle.push.sendTest(session);
    leave();

    expect(result.isOk()).toBe(true);
    expect(sender).toHaveBeenCalledTimes(1);
    expect(sender.mock.calls[0]?.[0].endpoint).toBe(
      `https://push.example/${session}`,
    );
    expect(sentPayloads()[0]).toMatchObject({
      title: "AI Assistant",
      body: "Notifications work",
      url: "/settings/general",
      silent: false,
    });
    expect(sender.mock.calls[0]?.[2]).toEqual({ urgency: "high" });
  });

  it("reports a test notification without a device or with a failed send", async () => {
    const session = newSession();
    const { push } = getContainer().cradle;

    expect((await push.sendTest(session))._unsafeUnwrapErr()).toEqual({
      type: "PUSH_DEVICE_NOT_FOUND",
    });
    subscribe(session);
    sender.mockResolvedValue("gone");
    expect((await push.sendTest(session))._unsafeUnwrapErr()).toEqual({
      type: "PUSH_FAILED",
    });
    expect(push.list(session)).toEqual([]);
  });

  it("subscribes an FCM token and sends through the FCM sender by level", async () => {
    const session = newSession();
    const other = newSession();
    const { push } = getContainer().cradle;
    push.subscribeFcm(other, { token: "fcm-token", locale: "en" }, CHROME_MAC);
    const device = push
      .subscribeFcm(
        session,
        { token: "fcm-token", locale: "en" },
        `${CHROME_MAC} AssistantApp`,
      )
      ._unsafeUnwrap();

    expect(device).toMatchObject({ browser: "App", current: true });
    expect(push.list(other)).toEqual([
      expect.objectContaining({ id: device.id, current: false }),
    ]);

    appendAssistant("Look", undefined, "attention");
    await expect.poll(() => fcmSender.mock.calls.length).toBe(1);
    expect(fcmSender.mock.calls[0]?.[0]).toEqual({
      endpoint: "fcm-token",
      keys: null,
    });
    expect(fcmSender.mock.calls[0]?.[1]).toMatchObject({ silent: false });
    expect(fcmSender.mock.calls[0]?.[2]).toEqual({ urgency: "high" });
    expect(sender).not.toHaveBeenCalled();
  });
});

describe("PushService without Firebase credentials", () => {
  const { getContainer, nukeAppState } = useTestDependencies({
    pushSenders: { fcm: null },
  });

  afterEach(() => {
    nukeAppState();
  });

  it("reports FCM as unavailable and rejects FCM subscriptions", () => {
    const { push, database } = getContainer().cradle;
    const session = hashToken(createSession(database));

    expect(push.capabilities()).toEqual({ fcm: false });
    expect(
      push
        .subscribeFcm(session, { token: "fcm-token", locale: "en" }, null)
        ._unsafeUnwrapErr(),
    ).toEqual({ type: "PUSH_UNAVAILABLE" });
  });
});
