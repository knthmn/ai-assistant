import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { PushDeviceDto } from "@/definitions/push.defn";

import { NotificationsSection } from "./NotificationsSection";

const mocks = vi.hoisted(() => ({
  push: {
    list: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    test: vi.fn(),
    capabilities: vi.fn(),
  },
  pushSupport: vi.fn(),
  notificationPermission: vi.fn(),
  subscribeThisDevice: vi.fn(),
  unsubscribeThisDevice: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/orpc", () => ({ client: { push: mocks.push } }));
vi.mock("@/lib/push", () => ({
  pushSupport: mocks.pushSupport,
  notificationPermission: mocks.notificationPermission,
  subscribeThisDevice: mocks.subscribeThisDevice,
  unsubscribeThisDevice: mocks.unsubscribeThisDevice,
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));

const thisDevice: PushDeviceDto = {
  id: "device-1",
  browser: "Chrome",
  system: "macOS",
  showContent: false,
  createdAt: new Date("2026-07-01T05:00:00Z"),
  lastSentAt: null,
  current: true,
};

const phone: PushDeviceDto = {
  id: "device-2",
  browser: "Safari",
  system: "iPhone",
  showContent: true,
  createdAt: new Date("2026-07-01T05:00:00Z"),
  lastSentAt: new Date("2026-07-02T05:00:00Z"),
  current: false,
};

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ComponentTestingProvider>
  );
}

describe("NotificationsSection", () => {
  beforeEach(() => {
    for (const mock of [
      ...Object.values(mocks.push),
      ...Object.values(mocks.toast),
      mocks.pushSupport,
      mocks.notificationPermission,
      mocks.subscribeThisDevice,
      mocks.unsubscribeThisDevice,
    ]) {
      mock.mockReset();
    }
    mocks.pushSupport.mockReturnValue("supported");
    mocks.notificationPermission.mockReturnValue("default");
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
  });

  it("explains an unsupported browser", async () => {
    mocks.push.list.mockResolvedValue([]);
    mocks.pushSupport.mockReturnValue("unsupported");
    render(<NotificationsSection />, { wrapper });

    expect(
      await screen.findByText("This browser does not support notifications."),
    ).toBeVisible();
  });

  it("tells iPhone users to add the app to the Home Screen", async () => {
    mocks.push.list.mockResolvedValue([]);
    mocks.pushSupport.mockReturnValue("needsHomeScreen");
    render(<NotificationsSection />, { wrapper });

    expect(
      await screen.findByText(/add the app to the Home Screen/),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Turn on notifications" }),
    ).toBeNull();
  });

  it("explains that the server cannot send to the app", async () => {
    mocks.push.list.mockResolvedValue([]);
    mocks.push.capabilities.mockResolvedValue({ fcm: false });
    mocks.pushSupport.mockReturnValue("native");
    render(<NotificationsSection />, { wrapper });

    expect(
      await screen.findByText(/The server has no Firebase credentials/),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Turn on notifications" }),
    ).toBeNull();
  });

  it("turns on notifications in the app and explains a denied permission", async () => {
    mocks.push.list.mockResolvedValue([]);
    mocks.push.capabilities.mockResolvedValue({ fcm: true });
    mocks.pushSupport.mockReturnValue("native");
    mocks.subscribeThisDevice.mockRejectedValue(
      new Error("NOTIFICATION_PERMISSION_DENIED"),
    );
    mocks.notificationPermission.mockReturnValue("denied");
    render(<NotificationsSection />, { wrapper });

    fireEvent.click(
      await screen.findByRole("button", { name: "Turn on notifications" }),
    );

    expect(
      await screen.findByText(/Notifications are blocked for this app/),
    ).toBeVisible();
    expect(mocks.toast.error).toHaveBeenCalledWith(
      "Notifications are not allowed for this app.",
    );
  });

  it("explains blocked notifications", async () => {
    mocks.push.list.mockResolvedValue([]);
    mocks.notificationPermission.mockReturnValue("denied");
    render(<NotificationsSection />, { wrapper });

    expect(await screen.findByText(/Notifications are blocked/)).toBeVisible();
  });

  it("turns on notifications for this device", async () => {
    mocks.push.list.mockResolvedValueOnce([]).mockResolvedValue([thisDevice]);
    mocks.subscribeThisDevice.mockResolvedValue(thisDevice);
    render(<NotificationsSection />, { wrapper });

    fireEvent.click(
      await screen.findByRole("button", { name: "Turn on notifications" }),
    );

    const status = await screen.findByText(
      "Notifications are on for Chrome on macOS.",
    );
    expect(status).toBeVisible();
    await waitFor(() => {
      expect(status).toHaveFocus();
    });
    expect(mocks.subscribeThisDevice).toHaveBeenCalledWith("en");
  });

  it("reports a refused permission", async () => {
    mocks.push.list.mockResolvedValue([]);
    mocks.subscribeThisDevice.mockRejectedValue(
      new Error("NOTIFICATION_PERMISSION_DENIED"),
    );
    mocks.notificationPermission
      .mockReturnValueOnce("default")
      .mockReturnValue("denied");
    render(<NotificationsSection />, { wrapper });

    fireEvent.click(
      await screen.findByRole("button", { name: "Turn on notifications" }),
    );

    await waitFor(() => {
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "Notifications are not allowed for this site.",
      );
    });
    expect(await screen.findByText(/Notifications are blocked/)).toBeVisible();
  });

  it("changes the content setting, sends a test and turns off", async () => {
    mocks.push.list.mockResolvedValue([thisDevice]);
    mocks.push.update.mockResolvedValue({ ...thisDevice, showContent: true });
    mocks.push.test.mockResolvedValue(undefined);
    mocks.push.delete.mockResolvedValue(undefined);
    mocks.unsubscribeThisDevice.mockResolvedValue(undefined);
    render(<NotificationsSection />, { wrapper });

    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: "Show message content in notifications",
      }),
    );
    await waitFor(() => {
      expect(mocks.push.update).toHaveBeenCalledWith({
        id: "device-1",
        showContent: true,
      });
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "Actions for this device" }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("menuitem", { name: "Send test notification" }),
      ).toBeEnabled();
    });
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Send test notification" }),
    );
    await waitFor(() => {
      expect(mocks.toast.success).toHaveBeenCalledWith(
        "Test notification sent.",
      );
    });

    mocks.push.list.mockResolvedValue([]);
    fireEvent.click(
      screen.getByRole("button", { name: "Turn off notifications" }),
    );
    expect(
      await screen.findByRole("button", { name: "Turn on notifications" }),
    ).toBeVisible();
    expect(mocks.push.delete).toHaveBeenCalledWith({ id: "device-1" });
    expect(mocks.unsubscribeThisDevice).toHaveBeenCalled();
  });

  it("shows the new content setting while it saves and reverts it on failure", async () => {
    mocks.push.list.mockResolvedValue([thisDevice]);
    let reject: (error: Error) => void = () => undefined;
    mocks.push.update.mockReturnValue(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    render(<NotificationsSection />, { wrapper });
    const checkbox = await screen.findByRole("checkbox", {
      name: "Show message content in notifications",
    });

    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(checkbox).toHaveAttribute("aria-disabled", "true");
    expect(checkbox).toBeEnabled();

    reject(new Error("offline"));
    await waitFor(() => {
      expect(checkbox).not.toBeChecked();
    });
    expect(mocks.toast.error).toHaveBeenCalledWith(
      "Could not save the setting. Try again.",
    );
  });

  it("reports a failed test notification", async () => {
    mocks.push.list.mockResolvedValue([thisDevice]);
    mocks.push.test.mockRejectedValue(
      new ORPCError("PUSH_FAILED", { status: 502 }),
    );
    render(<NotificationsSection />, { wrapper });

    fireEvent.click(
      await screen.findByRole("button", { name: "Actions for this device" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Send test notification" }),
    );

    await waitFor(() => {
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "Could not send the test notification.",
      );
    });
  });

  it("lists and removes other devices", async () => {
    mocks.push.list.mockResolvedValue([thisDevice, phone]);
    mocks.push.delete.mockResolvedValue(undefined);
    render(<NotificationsSection />, { wrapper });

    const item = within(
      await screen.findByRole("article", { name: "Safari on iPhone" }),
    );
    expect(item.getByText("Message content shown")).toBeVisible();

    mocks.push.list.mockResolvedValue([thisDevice]);
    fireEvent.click(
      item.getByRole("button", { name: "Actions for Safari on iPhone" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Remove device" }),
    );
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Remove device",
      }),
    );

    expect(await screen.findByText("Device removed.")).toBeVisible();
    expect(mocks.push.delete).toHaveBeenCalledWith({ id: "device-2" });
    expect(
      screen.queryByRole("article", { name: "Safari on iPhone" }),
    ).toBeNull();
  });
});
