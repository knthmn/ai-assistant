import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { FILE_MAX_BYTES } from "@/definitions/attachment.defn";
import {
  clearNativeHttpCache,
  nativeNotificationPermission,
  type ReceivedShare,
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
    shareTarget: {
      addListener: vi.fn(addListener),
      takePending: vi.fn(() => Promise.resolve({ shares: [] as unknown[] })),
      release: vi.fn(() => Promise.resolve()),
    },
    plugins: new Set(["ShareTarget"]),
    webApp: { clearHttpCache: vi.fn(() => Promise.resolve()) },
    subscribeFcm: vi.fn(),
  };
});

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => "android",
    isPluginAvailable: (name: string) => mocks.plugins.has(name),
    convertFileSrc: (path: string) =>
      `https://app.example/_capacitor_file_${path}`,
  },
  registerPlugin: (name: string) =>
    name === "WebApp" ? mocks.webApp : mocks.shareTarget,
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

function setup(receiveShare: (share: ReceivedShare) => void = vi.fn()) {
  return setupNativeApp({
    channelNames: { attention: "Important", normal: "Other" },
    openUrl: vi.fn(),
    shareStarting: vi.fn(),
    receiveShare,
  });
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
      shareStarting: vi.fn(),
      receiveShare: vi.fn(),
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
    await setup();

    emit("backButton", { canGoBack: true });
    expect(back).toHaveBeenCalledTimes(1);

    emit("backButton", { canGoBack: false });
    expect(mocks.app.minimizeApp).toHaveBeenCalledTimes(1);
  });
});

describe("share target", () => {
  const contents: Record<string, string> = {
    "/cache/share-target/s1/0": "image bytes",
    "/cache/share-target/s2/0": "notes",
  };

  beforeEach(() => {
    mocks.shareTarget.takePending.mockReset().mockResolvedValue({ shares: [] });
    mocks.shareTarget.release.mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        const path = url.replace("https://app.example/_capacitor_file_", "");
        const body = contents[path];
        return Promise.resolve(
          body === undefined
            ? new Response(null, { status: 404 })
            : new Response(body),
        );
      }),
    );
  });

  afterEach(() => {
    mocks.listeners.clear();
    vi.unstubAllGlobals();
  });

  it("loads a share that started the app and releases its copies", async () => {
    mocks.shareTarget.takePending.mockResolvedValue({
      shares: [
        {
          id: "s1",
          text: "Look at this",
          skipped: 1,
          extra: 3,
          files: [
            {
              path: "/cache/share-target/s1/0",
              name: "photo.jpg",
              type: "image/jpeg",
              size: 11,
            },
            { name: "huge.mp4", type: "video/mp4", tooLarge: true },
            {
              path: "/cache/share-target/s1/2",
              name: "big.zip",
              type: "application/zip",
              size: FILE_MAX_BYTES + 1,
            },
            {
              path: "/cache/share-target/s1/3",
              name: "gone.txt",
              type: "text/plain",
              size: 3,
            },
          ],
        },
      ],
    });
    const receiveShare = vi.fn<(share: ReceivedShare) => void>();

    await setup(receiveShare);

    await vi.waitFor(() => {
      expect(receiveShare).toHaveBeenCalledTimes(1);
    });
    const share = receiveShare.mock.calls[0]?.[0];
    expect(share?.text).toBe("Look at this");
    expect(share?.tooLarge).toEqual(["huge.mp4", "big.zip"]);
    expect(share?.overCount).toBe(3);
    expect(share?.unreadable).toBe(2);
    expect(share?.files.map((file) => [file.name, file.type])).toEqual([
      ["photo.jpg", "image/jpeg"],
    ]);
    await expect(share?.files[0]?.text()).resolves.toBe("image bytes");
    expect(mocks.shareTarget.release).toHaveBeenCalledWith({ id: "s1" });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
  });

  it("listens before it takes pending shares and keeps the order", async () => {
    mocks.shareTarget.takePending.mockImplementation(() => {
      expect(mocks.listeners.has("shareReceived")).toBe(true);
      return Promise.resolve({
        shares: [{ id: "s1", text: "first", skipped: 0, extra: 0, files: [] }],
      });
    });
    const receiveShare = vi.fn<(share: ReceivedShare) => void>();

    const remove = await setup(receiveShare);
    emit("shareReceived", {
      id: "s2",
      text: "",
      skipped: 0,
      extra: 0,
      files: [
        {
          path: "/cache/share-target/s2/0",
          name: "notes.txt",
          type: "text/plain",
          size: 5,
        },
      ],
    });

    await vi.waitFor(() => {
      expect(receiveShare).toHaveBeenCalledTimes(2);
    });
    expect(receiveShare.mock.calls.map(([share]) => share.text)).toEqual([
      "first",
      "",
    ]);
    expect(receiveShare.mock.calls[1]?.[0].files[0]?.name).toBe("notes.txt");
    expect(mocks.shareTarget.release.mock.calls).toEqual([
      [{ id: "s1" }],
      [{ id: "s2" }],
    ]);

    remove();
    await vi.waitFor(() => {
      expect(mocks.listeners.has("shareReceived")).toBe(false);
    });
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

describe("clearNativeHttpCache", () => {
  afterEach(() => {
    mocks.plugins.delete("WebApp");
    mocks.webApp.clearHttpCache.mockClear();
  });

  it("does nothing in an app that has no such function", async () => {
    await clearNativeHttpCache();

    expect(mocks.webApp.clearHttpCache).not.toHaveBeenCalled();
  });

  it("does not stop the sign-out when the app fails", async () => {
    mocks.plugins.add("WebApp");
    mocks.webApp.clearHttpCache.mockRejectedValueOnce(new Error("failed"));

    await expect(clearNativeHttpCache()).resolves.toBeUndefined();
    expect(mocks.webApp.clearHttpCache).toHaveBeenCalledTimes(1);
  });
});
