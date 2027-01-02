import {
  type InfiniteData,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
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

import type { LinkPageDto } from "@/definitions/link.defn";
import {
  CHAT_STREAM_HEARTBEAT_MS,
  type ChatEventDto,
  type MessageDto,
} from "@/definitions/message.defn";
import { orpc } from "@/lib/orpc";

import { clearChatSession } from "./chatSession";
import { messagesOptions, threadsOptions } from "./chatView";
import {
  LOST_AFTER_MS,
  retryLiveStatus,
  useLiveStatus,
} from "./liveStatusStore";
import type { ThreadData } from "./threadData";
import {
  RECONNECT_DELAY_MS,
  RESYNC_AFTER_MS,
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

vi.mock("@/lib/orpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/orpc")>()),
  client: { chat: { stream: mocks.stream } },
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

const queryKey = messagesOptions("main").queryKey;

function message(id: string): MessageDto {
  return {
    id,
    author: "assistant",
    level: "normal",
    text: id,
    threadId: null,
    clientKey: null,
    files: [],
    linkCard: null,
    replyTo: null,
    createdAt: new Date(0),
    readAt: null,
    editedAt: null,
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
    clearChatSession();
    vi.useRealTimers();
    vi.restoreAllMocks();
    mocks.stream.mockReset();
  });

  function render() {
    return renderHook(() => useChatStream({ after: "a", enabled: true }), {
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

  it("keeps a reply failure when the chat mounts again", async () => {
    const first = render();
    await flush();
    connections[0]?.push({ type: "replyFailed", messageId: "a" });
    await flush();
    first.unmount();

    const second = render();

    expect(second.result.current.failedMessageId).toBe("a");
  });

  it("applies thread lists and moves from the stream", async () => {
    const other = messagesOptions("01900002-0000-7000-8000-0000000000b3");
    queryClient.setQueryData<ThreadData>(other.queryKey, {
      pages: [{ messages: [], hasMore: false }],
      pageParams: [undefined],
    });
    render();
    await flush();

    connections[0]?.push({
      type: "threads",
      threads: [],
      mainUnread: false,
      mainReadUpToId: null,
    });
    connections[0]?.push({
      type: "moved",
      messages: [
        { ...message("a"), threadId: "01900002-0000-7000-8000-0000000000b3" },
      ],
      from: ["main"],
      to: "01900002-0000-7000-8000-0000000000b3",
    });
    await flush();

    expect(queryClient.getQueryData(threadsOptions.queryKey)).toEqual([]);
    expect(threadIds()).toEqual([]);
    expect(
      queryClient
        .getQueryData<ThreadData>(other.queryKey)
        ?.pages[0]?.messages.map((entry) => entry.id),
    ).toEqual(["a"]);
  });

  it("marks the media and link lists stale on messages that can change them", async () => {
    const mediaKey = orpc.chat.media.key({ input: { scope: "main" } });
    const linksKey = orpc.chat.links.key({ input: { scope: "main" } });
    function reset() {
      queryClient.setQueryData(mediaKey, { items: [] });
      queryClient.setQueryData(linksKey, { items: [] });
    }
    function stale() {
      return [
        queryClient.getQueryState(mediaKey)?.isInvalidated,
        queryClient.getQueryState(linksKey)?.isInvalidated,
      ];
    }
    reset();
    render();
    await flush();

    connections[0]?.push({ type: "message", message: message("b") });
    await flush();
    expect(stale()).toEqual([false, false]);

    connections[0]?.push({
      type: "message",
      message: { ...message("c"), text: "See www.example.com" },
    });
    await flush();
    expect(stale()).toEqual([false, true]);

    reset();
    connections[0]?.push({
      type: "message",
      message: {
        ...message("d"),
        files: [
          {
            id: "01900002-0000-7000-8000-0000000000b4",
            name: "a.png",
            size: 1,
            mediaType: "image/png",
            width: null,
            height: null,
          },
        ],
      },
    });
    await flush();
    expect(stale()).toEqual([true, false]);

    reset();
    connections[0]?.push({
      type: "moved",
      messages: [message("b")],
      from: ["main"],
      to: "main",
    });
    await flush();
    expect(stale()).toEqual([true, true]);
  });

  it("marks the chat search stale on messages with text and on moves", async () => {
    const searchKey = orpc.chat.search.key({
      input: { scope: "main", query: "x" },
    });
    function reset() {
      queryClient.setQueryData(searchKey, { ids: [], total: 0 });
    }
    function stale() {
      return queryClient.getQueryState(searchKey)?.isInvalidated;
    }
    reset();
    render();
    await flush();

    connections[0]?.push({
      type: "message",
      message: { ...message("b"), text: "" },
    });
    await flush();
    expect(stale()).toBe(false);

    connections[0]?.push({ type: "message", message: message("c") });
    await flush();
    expect(stale()).toBe(true);

    reset();
    connections[0]?.push({
      type: "moved",
      messages: [message("c")],
      from: ["main"],
      to: "main",
    });
    await flush();
    expect(stale()).toBe(true);
  });

  it("adds a ready link preview to its messages and to the Links tab", async () => {
    const threadId = "01900002-0000-7000-8000-0000000000b3";
    const other = messagesOptions(threadId);
    queryClient.setQueryData<ThreadData>(other.queryKey, {
      pages: [{ messages: [message("t")], hasMore: false }],
      pageParams: [undefined],
    });
    const preview = {
      id: "01900002-0000-7000-8000-0000000000b5",
      title: "A post",
      description: "",
      siteName: "",
      image: null,
    };
    const link = {
      id: "01900002-0000-7000-8000-0000000000b6",
      url: "https://example.com/post",
      title: null,
      domain: "example.com",
      previewId: preview.id,
      preview: null,
      messageId: "01900002-0000-7000-8000-0000000000b7",
      threadId: null,
      author: "user" as const,
      createdAt: new Date(0),
    };
    const linksKey = orpc.chat.links.infiniteKey({
      input: () => ({ scope: "main" }),
      initialPageParam: undefined,
    });
    queryClient.setQueryData(linksKey, {
      pages: [
        {
          items: [link, { ...link, id: "x", previewId: null }],
          hasMore: false,
          total: 2,
        },
      ],
      pageParams: [undefined],
    });
    render();
    await flush();

    const linkCard = {
      url: "https://example.com/post",
      domain: "example.com",
      preview,
    };
    connections[0]?.push({
      type: "linkPreview",
      preview,
      messages: [
        { id: "a", threadId: null, linkCard },
        { id: "t", threadId, linkCard },
      ],
    });
    await flush();

    expect(
      queryClient.getQueryData<ThreadData>(queryKey)?.pages[0]?.messages[0]
        ?.linkCard,
    ).toEqual(linkCard);
    expect(
      queryClient.getQueryData<ThreadData>(other.queryKey)?.pages[0]
        ?.messages[0]?.linkCard,
    ).toEqual(linkCard);
    expect(
      queryClient
        .getQueryData<InfiniteData<LinkPageDto>>(linksKey)
        ?.pages[0]?.items.map((item) => item.preview),
    ).toEqual([preview, null]);
  });

  it("patches an edited message and marks links and search stale", async () => {
    const searchKey = orpc.chat.search.key({
      input: { scope: "main", query: "x" },
    });
    const linksKey = orpc.chat.links.key({ input: { scope: "main" } });
    queryClient.setQueryData(searchKey, { ids: [], total: 0 });
    queryClient.setQueryData(linksKey, { items: [], hasMore: false, total: 0 });
    render();
    await flush();

    const edited = {
      ...message("a"),
      text: "fixed",
      editedAt: new Date(1),
    };
    connections[0]?.push({ type: "updated", message: edited });
    await flush();

    expect(
      queryClient.getQueryData<ThreadData>(queryKey)?.pages[0]?.messages,
    ).toEqual([edited]);
    expect(queryClient.getQueryState(searchKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(linksKey)?.isInvalidated).toBe(true);
  });

  it("marks the media list stale on an edit of a message with files", async () => {
    const mediaKey = orpc.chat.media.key({ input: { scope: "main" } });
    function reset() {
      queryClient.setQueryData(mediaKey, { items: [], hasMore: false });
    }
    function stale() {
      return queryClient.getQueryState(mediaKey)?.isInvalidated;
    }
    reset();
    render();
    await flush();

    connections[0]?.push({
      type: "updated",
      message: { ...message("a"), text: "x", editedAt: new Date(1) },
    });
    await flush();
    expect(stale()).toBe(false);

    const file = {
      id: "01900002-0000-7000-8000-0000000000b8",
      name: "a.png",
      size: 1,
      mediaType: "image/png",
      width: null,
      height: null,
    };
    connections[0]?.push({
      type: "updated",
      message: {
        ...message("a"),
        text: "y",
        files: [file],
        editedAt: new Date(2),
      },
    });
    await flush();
    expect(stale()).toBe(true);
  });

  it("ignores an edit that the cache already has", async () => {
    const searchKey = orpc.chat.search.key({
      input: { scope: "main", query: "x" },
    });
    const edited = { ...message("a"), text: "fixed", editedAt: new Date(1) };
    queryClient.setQueryData<ThreadData>(queryKey, {
      pages: [{ messages: [edited], hasMore: false }],
      pageParams: [undefined],
    });
    queryClient.setQueryData(searchKey, { ids: [], total: 0 });
    render();
    await flush();

    connections[0]?.push({ type: "updated", message: { ...edited } });
    await flush();

    expect(queryClient.getQueryState(searchKey)?.isInvalidated).toBe(false);
  });

  it("applies read receipts to every thread and keeps the main unread state", async () => {
    const other = messagesOptions("01900002-0000-7000-8000-0000000000b3");
    queryClient.setQueryData<ThreadData>(other.queryKey, {
      pages: [{ messages: [message("t")], hasMore: false }],
      pageParams: [undefined],
    });
    const { result } = render();
    await flush();
    const readAt = new Date(7);

    connections[0]?.push({
      type: "read",
      messages: [
        { id: "a", readAt },
        { id: "t", readAt },
      ],
    });
    connections[0]?.push({
      type: "threads",
      threads: [],
      mainUnread: true,
      mainReadUpToId: "r",
    });
    await flush();

    expect(
      queryClient.getQueryData<ThreadData>(queryKey)?.pages[0]?.messages[0]
        ?.readAt,
    ).toEqual(readAt);
    expect(
      queryClient.getQueryData<ThreadData>(other.queryKey)?.pages[0]
        ?.messages[0]?.readAt,
    ).toEqual(readAt);
    expect(result.current.mainUnread).toBe(true);
    expect(result.current.mainReadUpToId).toBe("r");
  });

  it("reports the read state as fresh only after this connection sent it", async () => {
    const first = render();
    await flush();
    connections[0]?.push({
      type: "threads",
      threads: [],
      mainUnread: false,
      mainReadUpToId: "r",
    });
    await flush();
    expect(first.result.current.readFresh).toBe(true);
    first.unmount();

    const { result } = render();
    await flush();
    expect(result.current.readFresh).toBe(false);
    expect(result.current.mainReadUpToId).toBeUndefined();

    connections[1]?.push({
      type: "threads",
      threads: [],
      mainUnread: true,
      mainReadUpToId: "r",
    });
    await flush();
    expect(result.current).toMatchObject({
      readFresh: true,
      mainUnread: true,
      mainReadUpToId: "r",
    });
  });

  it("forgets the read state while the page is hidden", async () => {
    const { result } = render();
    await flush();
    connections[0]?.push({
      type: "threads",
      threads: [],
      mainUnread: true,
      mainReadUpToId: "r",
    });
    await flush();
    expect(result.current.readFresh).toBe(true);

    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();

    expect(result.current.readFresh).toBe(false);
    visibility.mockRestore();
  });

  it("adds a streamed thread message to that thread only", async () => {
    render();
    await flush();

    connections[0]?.push({
      type: "message",
      message: {
        ...message("b"),
        threadId: "01900002-0000-7000-8000-0000000000b3",
      },
    });
    await flush();

    expect(threadIds()).toEqual(["a"]);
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

  it("reconnects at once after a long stream ends", async () => {
    render();
    await flush();
    await flush(CHAT_STREAM_HEARTBEAT_MS);
    connections[0]?.end();
    await flush();

    expect(connections).toHaveLength(2);
  });

  it("waits before reconnecting after a short stream ends", async () => {
    render();
    await flush();
    connections[0]?.end();
    await flush();
    expect(connections).toHaveLength(1);

    await flush(RECONNECT_DELAY_MS);
    expect(connections).toHaveLength(2);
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

  function spyOnResync() {
    return vi.spyOn(queryClient, "invalidateQueries");
  }

  it("does not refetch the message lists on the first connect", async () => {
    const invalidate = spyOnResync();
    render();
    await flush();

    expect(connections).toHaveLength(1);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("refetches the message lists after a failed stream reconnects", async () => {
    render();
    await flush();
    const invalidate = spyOnResync();
    connections[0]?.fail();
    await flush(RECONNECT_DELAY_MS);

    expect(connections).toHaveLength(2);
    expect(invalidate).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.chat.list.key() });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: orpc.chat.search.key(),
    });
  });

  it("refetches the message lists after the page was hidden", async () => {
    render();
    await flush();
    const invalidate = spyOnResync();
    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();

    expect(invalidate).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.chat.list.key() });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: orpc.chat.search.key(),
    });
  });

  it("refetches the message lists only when the chat was away for a while", async () => {
    const first = render();
    await flush();
    first.unmount();
    const invalidate = spyOnResync();

    render();
    await flush();
    expect(invalidate).not.toHaveBeenCalled();
    cleanup();

    await flush(RESYNC_AFTER_MS + 1);
    render();
    await flush();
    expect(invalidate).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.chat.list.key() });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: orpc.chat.search.key(),
    });
  });

  it("reconnects when the stream stays silent", async () => {
    render();
    await flush();
    await flush(STALL_TIMEOUT_MS - 1);
    connections[0]?.push({
      type: "status",
      working: false,
      assistantChats: [],
      agents: [],
    });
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

  it("closes the stream while the page is hidden", async () => {
    render();
    await flush();
    connections[0]?.push({ type: "message", message: message("b") });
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
    expect(connections[1]?.input).toEqual({ after: "b" });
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

    connections[0]?.push({
      type: "status",
      working: true,
      assistantChats: [],
      agents: [agent],
    });
    connections[0]?.push({ type: "replyFailed", messageId: "a" });
    await flush();
    expect(result.current).toEqual({
      mainUnread: false,
      mainReadUpToId: undefined,
      readFresh: false,
      failedMessageId: "a",
    });
    expect(renderHook(() => useLiveStatus()).result.current).toMatchObject({
      connection: "live",
      working: true,
      assistantChats: [],
      agents: [agent],
    });

    connections[0]?.push({ type: "message", message: message("b") });
    await flush();
    expect(result.current.failedMessageId).toBeUndefined();
  });

  it("keeps the live status through a planned reconnect", async () => {
    render();
    const status = renderHook(() => useLiveStatus());
    await flush();
    connections[0]?.push({
      type: "status",
      working: false,
      assistantChats: [],
      agents: [agent],
    });
    await flush(CHAT_STREAM_HEARTBEAT_MS);
    connections[0]?.end();
    await flush();
    expect(connections).toHaveLength(2);

    connections[1]?.push({
      type: "status",
      working: false,
      assistantChats: [],
      agents: [],
    });
    await flush();

    expect(status.result.current.stopped).toMatchObject([{ agent }]);
  });

  it("reports a lost connection and retries at once on request", async () => {
    render();
    const status = renderHook(() => useLiveStatus());
    await flush();
    connections[0]?.push({
      type: "status",
      working: true,
      assistantChats: [],
      agents: [agent],
    });
    await flush();
    mocks.stream.mockRejectedValue(new Error("offline"));
    connections[0]?.fail();
    await flush(LOST_AFTER_MS);
    expect(status.result.current.connection).toBe("lost");

    const attempts = mocks.stream.mock.calls.length;
    act(() => {
      retryLiveStatus();
    });
    await flush();
    expect(mocks.stream.mock.calls.length).toBe(attempts + 1);
    expect(status.result.current).toMatchObject({
      connection: "lost",
      retrying: true,
    });
    await flush(LOST_AFTER_MS);
    expect(status.result.current.retrying).toBe(false);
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
