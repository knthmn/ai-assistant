// @vitest-environment node

import { call } from "@orpc/server";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { pushRouter } from "@/server/endpoints/push.router";
import type { PushSendResult } from "@/server/push/PushSender";
import { useTestDependencies } from "@/server/testUtils";

const FIREFOX_ANDROID =
  "Mozilla/5.0 (Android 15; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0";

describe("pushRouter", () => {
  const sender = vi.fn<() => Promise<PushSendResult>>();
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies({
    pushSenders: { webpush: sender },
  });
  let headers: Headers;

  beforeEach(() => {
    sender.mockReset();
    sender.mockResolvedValue("sent");
    headers = signedInHeaders();
    headers.set("user-agent", FIREFOX_ANDROID);
  });

  afterEach(() => {
    nukeAppState();
  });

  function context(requestHeaders = headers) {
    return {
      context: { headers: requestHeaders, cradle: getContainer().cradle },
    };
  }

  const subscription = {
    endpoint: "https://push.example/device",
    keys: { p256dh: "BNcR-p256dh_key", auth: "auth_key" },
    locale: "en",
  };

  it("gives the VAPID public key", async () => {
    await expect(
      call(pushRouter.vapidKey, undefined, context()),
    ).resolves.toEqual({
      publicKey: getContainer().cradle.vapidKeys.publicKey,
    });
  });

  it("subscribes this device and lists it as current", async () => {
    const device = await call(pushRouter.subscribe, subscription, context());

    expect(device).toMatchObject({
      browser: "Firefox",
      system: "Android",
      showContent: false,
      current: true,
    });
    await expect(call(pushRouter.list, undefined, context())).resolves.toEqual([
      device,
    ]);
    const other = signedInHeaders();
    await expect(
      call(pushRouter.list, undefined, context(other)),
    ).resolves.toEqual([{ ...device, current: false }]);
  });

  it.each([
    "http://push.example/device",
    "javascript:alert(1)",
    `https://push.example/${"a".repeat(2048)}`,
  ])("rejects the endpoint %s", async (endpoint) => {
    await expect(
      call(pushRouter.subscribe, { ...subscription, endpoint }, context()),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("updates, tests and deletes a device", async () => {
    const device = await call(pushRouter.subscribe, subscription, context());

    await expect(
      call(pushRouter.update, { id: device.id, showContent: true }, context()),
    ).resolves.toMatchObject({ showContent: true });
    await call(pushRouter.test, undefined, context());
    expect(sender).toHaveBeenCalledTimes(1);
    await call(pushRouter.delete, { id: device.id }, context());
    await expect(call(pushRouter.list, undefined, context())).resolves.toEqual(
      [],
    );
  });

  it("reports missing devices and failed tests", async () => {
    await expect(
      call(pushRouter.delete, { id: "missing" }, context()),
    ).rejects.toMatchObject({ code: "PUSH_DEVICE_NOT_FOUND", status: 404 });
    await expect(
      call(pushRouter.update, { id: "missing", showContent: true }, context()),
    ).rejects.toMatchObject({ code: "PUSH_DEVICE_NOT_FOUND", status: 404 });
    await expect(
      call(pushRouter.test, undefined, context()),
    ).rejects.toMatchObject({ code: "PUSH_DEVICE_NOT_FOUND", status: 404 });

    await call(pushRouter.subscribe, subscription, context());
    sender.mockResolvedValue("failed");
    await expect(
      call(pushRouter.test, undefined, context()),
    ).rejects.toMatchObject({ code: "PUSH_FAILED", status: 502 });
  });

  it("reports FCM and subscribes an FCM token", async () => {
    await expect(
      call(pushRouter.capabilities, undefined, context()),
    ).resolves.toEqual({ fcm: true });
    await expect(
      call(
        pushRouter.subscribeFcm,
        { token: "fcm-token", locale: "en" },
        context(),
      ),
    ).resolves.toMatchObject({ current: true });
    await expect(
      call(pushRouter.subscribeFcm, { token: "", locale: "en" }, context()),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects signed-out access", async () => {
    const signedOut = context(new Headers());
    await expect(
      call(pushRouter.vapidKey, undefined, signedOut),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      call(pushRouter.list, undefined, signedOut),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      call(pushRouter.subscribe, subscription, signedOut),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      call(pushRouter.test, undefined, signedOut),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      call(pushRouter.capabilities, undefined, signedOut),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      call(
        pushRouter.subscribeFcm,
        { token: "fcm-token", locale: "en" },
        signedOut,
      ),
    ).rejects.toMatchObject({ status: 401 });
  });
});

describe("pushRouter without Firebase credentials", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies({
    pushSenders: { fcm: null },
  });

  afterEach(() => {
    nukeAppState();
  });

  it("rejects FCM subscriptions as unavailable", async () => {
    const context = {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
    await expect(
      call(pushRouter.capabilities, undefined, context),
    ).resolves.toEqual({ fcm: false });
    await expect(
      call(pushRouter.subscribeFcm, { token: "t", locale: "en" }, context),
    ).rejects.toMatchObject({ code: "PUSH_UNAVAILABLE", status: 503 });
  });
});
