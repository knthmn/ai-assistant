import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { pushSupport, subscribeThisDevice } from "@/lib/push";

const mocks = vi.hoisted(() => ({
  vapidKey: vi.fn(),
  subscribe: vi.fn(),
}));

const native = vi.hoisted(() => ({ isNativeApp: vi.fn(() => false) }));

vi.mock("@/lib/nativeApp", () => ({
  isNativeApp: native.isNativeApp,
  nativeNotificationPermission: () => "default",
  subscribeNativeDevice: vi.fn(),
  unsubscribeNativeDevice: vi.fn(),
  clearNativeNotifications: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({
  client: { push: { vapidKey: mocks.vapidKey, subscribe: mocks.subscribe } },
}));

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const IPAD_DESKTOP_MODE =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";
const CHROME =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

function base64Url(bytes: number[]) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function setBrowser(options: {
  userAgent: string;
  touchPoints?: number;
  standalone?: boolean;
  push?: boolean;
}) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(options.userAgent);
  Object.defineProperty(navigator, "maxTouchPoints", {
    configurable: true,
    value: options.touchPoints ?? 0,
  });
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: options.standalone ?? false })),
  );
  if (options.push === false) {
    Reflect.deleteProperty(window, "PushManager");
  } else {
    vi.stubGlobal("PushManager", function PushManager() {});
  }
  if (!("serviceWorker" in navigator)) {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {},
    });
  }
}

describe("pushSupport", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("asks iPhone users in a Safari tab to add the app to the Home Screen", () => {
    setBrowser({ userAgent: IPHONE, push: false });

    expect(pushSupport()).toBe("needsHomeScreen");
  });

  it("detects an iPad that sends a desktop user agent", () => {
    setBrowser({ userAgent: IPAD_DESKTOP_MODE, touchPoints: 5, push: false });

    expect(pushSupport()).toBe("needsHomeScreen");
  });

  it("supports the Home Screen app on iOS", () => {
    setBrowser({ userAgent: IPHONE, standalone: true });

    expect(pushSupport()).toBe("supported");
  });

  it("reports the native app", () => {
    native.isNativeApp.mockReturnValueOnce(true);

    expect(pushSupport()).toBe("native");
  });

  it("supports a desktop browser and rejects one without the Push API", () => {
    setBrowser({ userAgent: CHROME });
    expect(pushSupport()).toBe("supported");

    setBrowser({ userAgent: CHROME, push: false });
    expect(pushSupport()).toBe("unsupported");
  });
});

describe("subscribeThisDevice", () => {
  const serverKey = [4, 1, 2, 3];
  let existing: {
    options: { applicationServerKey: ArrayBuffer | null };
    unsubscribe: ReturnType<typeof vi.fn>;
    toJSON: () => unknown;
  } | null;
  const pushManager = {
    getSubscription: vi.fn(() => Promise.resolve(existing)),
    subscribe: vi.fn(),
  };

  function subscription(endpoint: string, key: number[]) {
    return {
      options: { applicationServerKey: new Uint8Array(key).buffer },
      unsubscribe: vi.fn(() => Promise.resolve(true)),
      toJSON: () => ({ endpoint, keys: { p256dh: "p", auth: "a" } }),
    };
  }

  beforeEach(() => {
    existing = null;
    pushManager.getSubscription.mockClear();
    pushManager.subscribe.mockReset();
    mocks.vapidKey.mockResolvedValue({ publicKey: base64Url(serverKey) });
    mocks.subscribe.mockResolvedValue({});
    vi.stubGlobal("Notification", {
      requestPermission: () => Promise.resolve("granted"),
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register: () => Promise.resolve({ pushManager }) },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reuses a subscription for the current server key", async () => {
    existing = subscription("https://push.example/kept", serverKey);

    await subscribeThisDevice("en");

    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(mocks.subscribe).toHaveBeenCalledWith({
      endpoint: "https://push.example/kept",
      keys: { p256dh: "p", auth: "a" },
      locale: "en",
    });
  });

  it("replaces a subscription made for another server key", async () => {
    const stale = subscription("https://push.example/stale", [4, 9, 9, 9]);
    existing = stale;
    pushManager.subscribe.mockResolvedValue(
      subscription("https://push.example/fresh", serverKey),
    );

    await subscribeThisDevice("en");

    expect(stale.unsubscribe).toHaveBeenCalled();
    expect(pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: base64Url(serverKey),
    });
    expect(mocks.subscribe).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: "https://push.example/fresh" }),
    );
  });

  it("stops when the permission is refused", async () => {
    vi.stubGlobal("Notification", {
      requestPermission: () => Promise.resolve("denied"),
    });

    await expect(subscribeThisDevice("en")).rejects.toThrow(
      "NOTIFICATION_PERMISSION_DENIED",
    );
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });
});
