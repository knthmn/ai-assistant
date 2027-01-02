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

import type { ChatEventDto, ChatSummaryDto } from "@/definitions/message.defn";

import { clearChatSession, useNavigationState } from "../-chat/chatSession";
import {
  LOST_AFTER_MS,
  retryLiveStatus,
  useLiveStatus,
} from "../-chat/liveStatusStore";
import { useChatStream } from "../-chat/useChatStream";
import { useChatSummary } from "./useChatSummary";

const mocks = vi.hoisted(() => ({ summary: vi.fn(), stream: vi.fn() }));

vi.mock("@/lib/orpc", async (original) => ({
  ...(await original<typeof import("@/lib/orpc")>()),
  client: { chat: { summary: mocks.summary, stream: mocks.stream } },
}));

const agent = {
  name: "flights",
  chat: null,
  title: "Comparing flights",
  step: null,
  detail: null,
  startedAt: new Date(0),
  reporting: false,
  id: "flights",
};

function connection() {
  return new TransformStream<ChatSummaryDto, ChatSummaryDto>();
}

describe("useChatSummary", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    clearChatSession();
    mocks.summary.mockReset();
    mocks.stream.mockReset();
    vi.useRealTimers();
  });

  function flush(ms = 0) {
    return act(() => vi.advanceTimersByTimeAsync(ms));
  }

  it("keeps the threads on a heartbeat and follows the live status", async () => {
    const stream = connection();
    const writer = stream.writable.getWriter();
    mocks.summary.mockResolvedValue(stream.readable);
    renderHook(() => {
      useChatSummary(true);
    });
    const status = renderHook(() => useLiveStatus());
    const navigation = renderHook(() => useNavigationState());

    void writer.write({
      mainUnread: false,
      threads: [],
      status: { working: false, assistantChats: [], agents: [agent] },
    });
    await flush();
    expect(status.result.current.agents).toEqual([agent]);

    void writer.write({
      mainUnread: true,
      status: { working: true, assistantChats: [], agents: [] },
    });
    await flush();
    expect(navigation.result.current).toEqual({
      mainUnread: true,
      threads: [],
    });
    expect(status.result.current).toMatchObject({
      working: true,
      assistantChats: [],
      agents: [],
      stopped: [{ agent }],
    });
  });

  it("reports a lost connection and retries at once on request", async () => {
    mocks.summary.mockRejectedValue(new Error("offline"));
    renderHook(() => {
      useChatSummary(true);
    });
    const status = renderHook(() => useLiveStatus());
    await flush(LOST_AFTER_MS);
    expect(status.result.current.connection).toBe("lost");

    const stream = connection();
    mocks.summary.mockResolvedValue(stream.readable);
    void stream.writable.getWriter().write({
      mainUnread: false,
      threads: [],
      status: { working: false, assistantChats: [], agents: [agent] },
    });
    act(() => {
      retryLiveStatus();
    });
    await flush();
    expect(status.result.current).toMatchObject({
      connection: "live",
      agents: [agent],
      stopped: [],
    });
  });

  function renderBoth(covered: boolean) {
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    return renderHook(
      (props: { chat: boolean; summary: boolean }) => {
        useChatStream({ after: undefined, enabled: props.chat });
        useChatSummary(props.summary);
        return useLiveStatus();
      },
      { wrapper, initialProps: { chat: !covered, summary: covered } },
    );
  }

  function readableUntil(
    readable: ReadableStream,
    signal: AbortSignal | undefined,
  ) {
    const relay = new TransformStream();
    void readable
      .pipeTo(relay.writable, signal === undefined ? {} : { signal })
      .catch(() => undefined);
    return relay.readable;
  }

  function connectBoth() {
    const chat = new TransformStream<ChatEventDto, ChatEventDto>();
    const summary = connection();
    const open =
      (readable: ReadableStream) =>
      (_input: unknown, options?: { signal?: AbortSignal }) =>
        Promise.resolve(readableUntil(readable, options?.signal));
    mocks.stream.mockImplementation(open(chat.readable));
    mocks.summary.mockImplementation(open(summary.readable));
    return {
      chat: chat.writable.getWriter(),
      summary: summary.writable.getWriter(),
    };
  }

  const chatStatus: ChatEventDto = {
    type: "status",
    working: false,
    assistantChats: [],
    agents: [agent],
  };
  const summaryStatus = {
    mainUnread: false,
    threads: [],
    status: { working: false, assistantChats: [], agents: [agent] },
  };

  it.each([true, false])(
    "keeps the status when the streams switch, starting covered: %s",
    async (covered) => {
      const writers = connectBoth();
      const { result, rerender } = renderBoth(covered);
      if (covered) void writers.summary.write(summaryStatus);
      else void writers.chat.write(chatStatus);
      await flush();
      expect(result.current.agents).toEqual([agent]);

      rerender({ chat: covered, summary: !covered });
      if (covered) void writers.chat.write(chatStatus);
      else void writers.summary.write(summaryStatus);
      await flush();
      await flush(LOST_AFTER_MS * 2);
      expect(result.current).toMatchObject({
        connection: "live",
        agents: [agent],
        stopped: [],
      });
    },
  );

  it.each([true, false])(
    "reports a lost connection as soon as the device is offline, covered: %s",
    async (covered) => {
      const writers = connectBoth();
      const { result } = renderBoth(covered);
      if (covered) void writers.summary.write(summaryStatus);
      else void writers.chat.write(chatStatus);
      await flush();
      const mock = covered ? mocks.summary : mocks.stream;
      mock.mockRejectedValue(new Error("offline"));
      window.dispatchEvent(new Event("offline"));
      await flush(LOST_AFTER_MS);
      expect(result.current.connection).toBe("lost");

      const back = connectBoth();
      window.dispatchEvent(new Event("online"));
      if (covered) void back.summary.write(summaryStatus);
      else void back.chat.write(chatStatus);
      await flush();
      expect(result.current.connection).toBe("live");
    },
  );

  it.each([true, false])(
    "reports a lost connection when the stream stops without another, covered: %s",
    async (covered) => {
      const writers = connectBoth();
      const { result, rerender } = renderBoth(covered);
      if (covered) void writers.summary.write(summaryStatus);
      else void writers.chat.write(chatStatus);
      await flush();
      expect(result.current.connection).toBe("live");

      rerender({ chat: false, summary: false });
      await flush(LOST_AFTER_MS);
      expect(result.current.connection).toBe("lost");
    },
  );
});
