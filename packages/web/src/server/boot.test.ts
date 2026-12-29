import { pino } from "pino";
import { describe, expect, it, vi } from "vite-plus/test";

import { handleShutdownSignals, shutDown } from "@/server/boot";

describe("shutDown", () => {
  it("stops the timers, webhook delivery and link previews, then closes the agent and the sandbox, also when the agent fails to close", async () => {
    const order: string[] = [];
    const agent = {
      start: vi.fn(),
      submit: vi.fn(),
      enqueue: vi.fn(),
      withdraw: vi.fn(),
      state: vi.fn(),
      watch: vi.fn(),
      liveStatuses: vi.fn(),
      watchWork: vi.fn(),
      placedChatMessageIds: vi.fn(),
      abortConversation: vi.fn(),
      abortTask: vi.fn(),
      close: vi.fn(() => {
        order.push("agent");
        return Promise.reject(new Error("storage locked"));
      }),
    };
    const sandbox = {
      hold: vi.fn(),
      close: vi.fn(() => {
        order.push("sandbox");
        return Promise.resolve();
      }),
    };

    const timerScheduler = {
      start: vi.fn(),
      poke: vi.fn(),
      close: vi.fn(() => {
        order.push("timers");
        return Promise.resolve();
      }),
    };

    const webhookDelivery = {
      stop: vi.fn(() => {
        order.push("webhooks");
        return Promise.resolve();
      }),
    };

    const linkPreview = {
      stop: vi.fn(() => {
        order.push("linkPreviews");
        return Promise.resolve();
      }),
    };

    await shutDown({
      agent,
      sandbox,
      timerScheduler,
      webhookDelivery,
      watchCheck: {
        stop: () => {
          order.push("watchCheck");
          return Promise.resolve();
        },
      },
      watchDelivery: {
        stop: () => {
          order.push("watchDelivery");
          return Promise.resolve();
        },
      },
      linkPreview,
      browserReminder: { stop: vi.fn() },
      agentLiveStatus: { stop: vi.fn() },
      logger: pino({ level: "silent" }),
    });

    expect(order).toEqual([
      "timers",
      "webhooks",
      "watchCheck",
      "watchDelivery",
      "linkPreviews",
      "agent",
      "sandbox",
    ]);
  });

  it("exits after the shutdown and a grace time, or at once on a second signal", async () => {
    vi.useFakeTimers();
    try {
      const exit = vi.fn();
      const onSignal = handleShutdownSignals(() => Promise.resolve(), exit);

      onSignal("SIGTERM");
      await vi.advanceTimersByTimeAsync(4_999);
      expect(exit).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(exit).toHaveBeenCalledWith(143);

      exit.mockClear();
      onSignal("SIGINT");
      expect(exit).toHaveBeenCalledWith(130);
    } finally {
      vi.useRealTimers();
    }
  });

  it("exits after the limit when the shutdown hangs", async () => {
    vi.useFakeTimers();
    try {
      const exit = vi.fn();
      const onSignal = handleShutdownSignals(
        () => new Promise<void>(() => undefined),
        exit,
      );

      onSignal("SIGTERM");
      await vi.advanceTimersByTimeAsync(59_999);
      expect(exit).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(exit).toHaveBeenCalledWith(143);
    } finally {
      vi.useRealTimers();
    }
  });
});
