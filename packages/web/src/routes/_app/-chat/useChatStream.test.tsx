import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { ChatEventDto, MessageDto } from "@/definitions/message.defn";

import type { ThreadData } from "./threadData";
import {
  RECONNECT_DELAY_MS,
  STALL_TIMEOUT_MS,
  useChatStream,
} from "./useChatStream";

type Connection = {
  input: { after: string | undefined };
  signal: AbortSignal;
  events: ChatEventDto[];
  push: (event: ChatEventDto) => void;
  end: () => void;
  fail: () => void;
};

const mocks = vi.hoisted(() => ({
  stream: vi.fn<(...args: unknown[]) => unknown>(),
}));

vi.mock("@/lib/orpc", () => ({
  client: { chat: { stream: mocks.stream } },
}));

const queryKey = ["thread"];

function message(id: string): MessageDto {
  return {
    id,
    author: "assistant",
    text: id,
    clientKey: null,
    files: [],
    createdAt: new Date(0),
  };
}

describe("useChatStream", () => {
  let connections: Connection[];
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.useFakeTimers();
    connections = [];
    queryClient = new QueryClient();
    queryClient.setQueryData<ThreadData>(queryKey, {
      pages: [{ messages: [message("a")], hasMore: false }],
      pageParams: [undefined],
    });
    mocks.stream.mockImplementation((input, options) => {
      const { signal } = options as { signal: AbortSignal };
      const queue: ChatEventDto[] = [];
      let wake: (() => void) | undefined;
      let state: "open" | "ended" | "failed" = "open";
      const connection: Connection = {
        input: input as Connection["input"],
        signal,
        events: queue,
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
    return renderHook(
      () => useChatStream({ queryKey, after: "a", enabled: true }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        ),
      },
    );
  }

  async function flush(ms = 0) {
    await act(() => vi.advanceTimersByTimeAsync(ms));
  }

  function threadIds() {
    return queryClient
      .getQueryData<ThreadData>(queryKey)
      ?.pages.flatMap((page) => page.messages.map((entry) => entry.id));
  }

  it("adds streamed messages to the thread", async () => {
    render();
    await flush();

    connections[0]?.push({ type: "message", message: message("b") });
    await flush();

    expect(connections[0]?.input).toEqual({ after: "a" });
    expect(threadIds()).toEqual(["b", "a"]);
  });

  it("reconnects after the stream ends, from the last message", async () => {
    render();
    await flush();
    connections[0]?.push({ type: "message", message: message("b") });
    connections[0]?.end();
    await flush();

    await flush(RECONNECT_DELAY_MS);

    expect(connections).toHaveLength(2);
    expect(connections[1]?.input).toEqual({ after: "b" });
  });

  it("reconnects after the stream fails", async () => {
    render();
    await flush();
    connections[0]?.fail();
    await flush();

    await flush(RECONNECT_DELAY_MS);

    expect(connections).toHaveLength(2);
    expect(connections[1]?.input).toEqual({ after: "a" });
  });

  it("reconnects when the stream stays silent", async () => {
    render();
    await flush();
    await flush(STALL_TIMEOUT_MS - 1);
    connections[0]?.push({ type: "status", working: false });
    await flush(STALL_TIMEOUT_MS - 1);
    expect(connections).toHaveLength(1);

    await flush(1 + RECONNECT_DELAY_MS);

    expect(connections[0]?.signal.aborted).toBe(true);
    expect(connections).toHaveLength(2);
  });

  it("reconnects at once when the page becomes visible", async () => {
    render();
    await flush();

    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();

    expect(connections[0]?.signal.aborted).toBe(true);
    expect(connections).toHaveLength(2);
  });

  it("keeps the delay for later drops after waking a wait", async () => {
    render();
    await flush();
    connections[0]?.fail();
    await flush();

    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(connections).toHaveLength(2);

    connections[1]?.fail();
    await flush(RECONNECT_DELAY_MS - 1);
    expect(connections).toHaveLength(2);
    await flush(1);
    expect(connections).toHaveLength(3);
  });

  it("reports the status and clears a failed reply on the next message", async () => {
    const { result } = render();
    await flush();

    connections[0]?.push({ type: "status", working: true });
    connections[0]?.push({ type: "replyFailed", messageId: "a" });
    await flush();
    expect(result.current).toEqual({ working: true, failedMessageId: "a" });

    connections[0]?.push({ type: "message", message: message("b") });
    await flush();
    expect(result.current.failedMessageId).toBeUndefined();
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
