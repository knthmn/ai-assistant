import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vite-plus/test";

import type { ActivityEventDto } from "@/definitions/activity.defn";

import { LOST_AFTER_MS } from "../-chat/liveStatusStore";
import {
  activityQueryKey,
  RECONNECT_DELAY_MS,
  STALL_TIMEOUT_MS,
  useActivityStream,
} from "./useActivityStream";

const LATEST_ID = "01900000-0000-7000-8000-000000000001";

type Connection = {
  signal: AbortSignal;
  push: (event: ActivityEventDto) => void;
  end: () => void;
  fail: () => void;
};

const mocks = vi.hoisted(() => ({
  stream: vi.fn<(...args: unknown[]) => unknown>(),
}));

vi.mock("@/lib/orpc", () => ({
  client: { activity: { stream: mocks.stream } },
}));

describe("useActivityStream", () => {
  let connections: Connection[];
  let queryClient: QueryClient;
  let invalidate: MockInstance<QueryClient["invalidateQueries"]>;

  beforeEach(() => {
    vi.useFakeTimers();
    connections = [];
    queryClient = new QueryClient();
    invalidate = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);
    mocks.stream.mockImplementation((_input, options) => {
      const { signal } = options as { signal: AbortSignal };
      const queue: ActivityEventDto[] = [];
      let wake: (() => void) | undefined;
      let state: "open" | "ended" | "failed" = "open";
      const connection: Connection = {
        signal,
        push: (event) => {
          queue.push(event);
          wake?.();
        },
        end: () => {
          state = "ended";
          wake?.();
        },
        fail: () => {
          state = "failed";
          wake?.();
        },
      };
      signal.addEventListener("abort", () => {
        state = "failed";
        wake?.();
      });
      connections.push(connection);
      async function* events() {
        for (;;) {
          const next = queue.shift();
          if (next !== undefined) {
            yield next;
            continue;
          }
          if (state === "ended") return;
          if (state === "failed") throw new Error("stream failed");
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      }
      return Promise.resolve(events());
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    mocks.stream.mockReset();
  });

  function render() {
    return renderHook(() => useActivityStream(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });
  }

  async function flush(ms = 0) {
    await act(() => vi.advanceTimersByTimeAsync(ms));
  }

  it("invalidates the activity queries on ready and changed, not on heartbeat", async () => {
    render();
    await flush();

    connections[0]?.push({ type: "ready", latestId: null });
    await flush();
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({
      queryKey: activityQueryKey,
    });

    connections[0]?.push({ type: "heartbeat" });
    await flush();
    expect(invalidate).toHaveBeenCalledTimes(1);

    connections[0]?.push({ type: "changed" });
    await flush();
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it("reconnects at once after an open stream ends", async () => {
    render();
    await flush();
    connections[0]?.push({ type: "ready", latestId: null });
    connections[0]?.end();
    await flush();

    expect(connections).toHaveLength(2);
  });

  it("invalidates on the first ready even when the feed is empty", async () => {
    render();
    await flush();

    connections[0]?.push({ type: "ready", latestId: null });
    await flush();

    expect(invalidate).toHaveBeenCalledOnce();
  });

  it("does not invalidate on a reconnect ready with the same latest id", async () => {
    render();
    await flush();
    connections[0]?.push({ type: "ready", latestId: LATEST_ID });
    connections[0]?.end();
    await flush();

    connections[1]?.push({ type: "ready", latestId: LATEST_ID });
    await flush();

    expect(invalidate).toHaveBeenCalledOnce();
  });

  it("invalidates on a reconnect ready with a different latest id", async () => {
    render();
    await flush();
    connections[0]?.push({ type: "ready", latestId: null });
    connections[0]?.end();
    await flush();

    connections[1]?.push({ type: "ready", latestId: LATEST_ID });
    await flush();

    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it("invalidates on the ready after a changed event", async () => {
    render();
    await flush();
    connections[0]?.push({ type: "ready", latestId: LATEST_ID });
    connections[0]?.push({ type: "changed" });
    connections[0]?.end();
    await flush();
    expect(invalidate).toHaveBeenCalledTimes(2);

    connections[1]?.push({ type: "ready", latestId: LATEST_ID });
    await flush();

    expect(invalidate).toHaveBeenCalledTimes(3);
  });

  it("waits before reconnecting after a stream ends without events", async () => {
    render();
    await flush();
    connections[0]?.end();
    await flush();
    expect(connections).toHaveLength(1);

    await flush(RECONNECT_DELAY_MS);
    expect(connections).toHaveLength(2);
  });

  it("waits before reconnecting after the stream fails", async () => {
    render();
    await flush();
    connections[0]?.push({ type: "ready", latestId: null });
    connections[0]?.fail();
    await flush(RECONNECT_DELAY_MS - 1);
    expect(connections).toHaveLength(1);

    await flush(1);
    expect(connections).toHaveLength(2);
  });

  it("reconnects when the stream stays silent", async () => {
    render();
    await flush();
    await flush(STALL_TIMEOUT_MS - 1);
    connections[0]?.push({ type: "heartbeat" });
    await flush(STALL_TIMEOUT_MS - 1);
    expect(connections).toHaveLength(1);

    await flush(1 + RECONNECT_DELAY_MS);

    expect(connections[0]?.signal.aborted).toBe(true);
    expect(connections).toHaveLength(2);
  });

  it("closes the stream while the page is hidden", async () => {
    render();
    await flush();
    const visibility = vi.spyOn(document, "visibilityState", "get");

    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await flush(RECONNECT_DELAY_MS * 5);
    expect(connections[0]?.signal.aborted).toBe(true);
    expect(connections).toHaveLength(1);

    window.dispatchEvent(new Event("online"));
    await flush(RECONNECT_DELAY_MS);
    expect(connections).toHaveLength(1);

    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(connections).toHaveLength(2);
  });

  it("does not connect while the page starts hidden", async () => {
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    render();
    await flush(RECONNECT_DELAY_MS * 2);
    expect(connections).toHaveLength(0);

    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(connections).toHaveLength(1);
  });

  it("reports a lost connection with the last time it heard the server", async () => {
    const { result } = render();
    await flush();
    connections[0]?.push({ type: "ready", latestId: null });
    await flush();
    const heardAt = Date.now();
    mocks.stream.mockRejectedValue(new Error("offline"));
    connections[0]?.fail();
    await flush(LOST_AFTER_MS - 1);
    expect(result.current.lost).toBe(false);

    await flush(1);
    expect(result.current).toMatchObject({ lost: true, heardAt });
  });

  it("reports a lost connection soon after the browser goes offline", async () => {
    const { result } = render();
    await flush();
    connections[0]?.push({ type: "ready", latestId: null });
    await flush();
    mocks.stream.mockRejectedValue(new Error("offline"));
    window.dispatchEvent(new Event("offline"));
    await flush(LOST_AFTER_MS);

    expect(connections[0]?.signal.aborted).toBe(true);
    expect(result.current.lost).toBe(true);
  });

  it("clears the lost connection after a requested reconnect", async () => {
    const { result } = render();
    await flush();
    await flush(LOST_AFTER_MS);
    expect(result.current).toMatchObject({ lost: true, heardAt: undefined });

    act(() => {
      result.current.reconnect();
    });
    await flush();
    connections.at(-1)?.push({ type: "ready", latestId: null });
    await flush();
    expect(result.current.lost).toBe(false);
  });

  it("does not report a lost connection while the page is hidden", async () => {
    const { result } = render();
    await flush();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await flush(LOST_AFTER_MS * 2);

    expect(result.current.lost).toBe(false);
  });

  it("stops when unmounted", async () => {
    const { unmount } = render();
    await flush();

    unmount();
    await flush(RECONNECT_DELAY_MS * 2);

    expect(connections[0]?.signal.aborted).toBe(true);
    expect(connections).toHaveLength(1);
  });
});
