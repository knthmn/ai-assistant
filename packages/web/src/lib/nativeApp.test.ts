import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  nativeNotificationPermission,
  setupNativeApp,
  subscribeNativeDevice,
} from "@/lib/nativeApp";

type Listener = (event: unknown) => void;

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, (event: unknown) => void>();
  const addListener = (name: string, listener: (event: unknown) => void) => {
    listeners.set(name, listener);
    return Promise.resolve({
      remove: () => {
        listeners.delete(name);
        return Promise.resolve();
      },
    });
  };
  return {
    listeners,
    push: {
      addListener: vi.fn(addListener),
      createChannel: vi.fn(() => Promise.resolve()),
      requestPermissions: vi.fn(),
      register: vi.fn(),
    },
    app: {
      addListener: vi.fn(addListener),
      minimizeApp: vi.fn(() => Promise.resolve()),
    },
    subscribeFcm: vi.fn(),
  };
});

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
}));
vi.mock("@capacitor/push-notifications", () => ({
  PushNotifications: mocks.push,
}));
vi.mock("@capacitor/app", () => ({ App: mocks.app }));
vi.mock("@/lib/orpc", () => ({
  client: { push: { subscribeFcm: mocks.subscribeFcm } },
}));

function emit(name: string, event: unknown) {
  const listener: Listener | undefined = mocks.listeners.get(name);
  if (listener === undefined) throw new Error(`No listener for ${name}`);
  listener(event);
}

describe("setupNativeApp", () => {
  afterEach(() => {
    mocks.listeners.clear();
    vi.restoreAllMocks();
  });

  it("creates the channels and opens the URL of a tapped notification", async () => {
    const openUrl = vi.fn();
    const remove = await setupNativeApp({
      channelNames: { attention: "Important", normal: "Other" },
      openUrl,
    });

    expect(mocks.push.createChannel).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "attention",
        name: "Important",
        importance: 4,
      }),
    );
    expect(mocks.push.createChannel).toHaveBeenCalledWith(
      expect.objectContaining({ id: "normal", name: "Other", importance: 2 }),
    );

    emit("pushNotificationActionPerformed", {
      notification: { data: { url: "/?message=m1" } },
    });
    emit("pushNotificationActionPerformed", {
      notification: { data: { url: "https://evil.example/" } },
    });
    expect(openUrl.mock.calls).toEqual([["/?message=m1"]]);

    remove();
    await vi.waitFor(() => {
      expect(mocks.listeners.size).toBe(0);
    });
  });

  it("goes back with the back button and minimizes at the start", async () => {
    const back = vi
      .spyOn(window.history, "back")
      .mockImplementation(() => undefined);
    await setupNativeApp({
      channelNames: { attention: "Important", normal: "Other" },
      openUrl: vi.fn(),
    });

    emit("backButton", { canGoBack: true });
    expect(back).toHaveBeenCalledTimes(1);

    emit("backButton", { canGoBack: false });
    expect(mocks.app.minimizeApp).toHaveBeenCalledTimes(1);
  });
});

describe("subscribeNativeDevice", () => {
  beforeEach(() => {
    mocks.push.requestPermissions.mockReset();
    mocks.push.register.mockReset();
    mocks.subscribeFcm.mockReset();
  });

  it("registers with FCM and sends the token to the server", async () => {
    mocks.push.requestPermissions.mockResolvedValue({ receive: "granted" });
    mocks.push.register.mockImplementation(() => {
      emit("registration", { value: "fcm-token" });
      return Promise.resolve();
    });
    mocks.subscribeFcm.mockResolvedValue({ id: "device" });

    await expect(subscribeNativeDevice("en")).resolves.toEqual({
      id: "device",
    });

    expect(mocks.subscribeFcm).toHaveBeenCalledWith({
      token: "fcm-token",
      locale: "en",
    });
    expect(nativeNotificationPermission()).toBe("granted");
    expect(mocks.listeners.has("registration")).toBe(false);
  });

  it("fails on a registration error", async () => {
    mocks.push.requestPermissions.mockResolvedValue({ receive: "granted" });
    mocks.push.register.mockImplementation(() => {
      emit("registrationError", { error: "SERVICE_NOT_AVAILABLE" });
      return Promise.resolve();
    });

    await expect(subscribeNativeDevice("en")).rejects.toThrow(
      "SERVICE_NOT_AVAILABLE",
    );
    expect(mocks.subscribeFcm).not.toHaveBeenCalled();
  });

  it("reports a denied permission", async () => {
    mocks.push.requestPermissions.mockResolvedValue({ receive: "denied" });

    await expect(subscribeNativeDevice("en")).rejects.toThrow(
      "NOTIFICATION_PERMISSION_DENIED",
    );
    expect(nativeNotificationPermission()).toBe("denied");
    expect(mocks.push.register).not.toHaveBeenCalled();
  });
});
