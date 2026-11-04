import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { MessageDto } from "@/definitions/message.defn";

import { clearChatSession } from "./chatSession";
import { messagesOptions } from "./chatView";
import type { ThreadData } from "./threadData";
import { usePendingMessages } from "./usePendingMessages";

const mocks = vi.hoisted(() => ({
  send: vi.fn<
    (input: {
      text: string;
      clientKey: string;
      files: File[];
      thread: unknown;
      replyTo?: string;
    }) => unknown
  >(),
}));

vi.mock("@/lib/orpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/orpc")>()),
  client: { chat: { send: mocks.send } },
}));

const queryKey = messagesOptions("main").queryKey;

describe("usePendingMessages", () => {
  afterEach(() => {
    cleanup();
    clearChatSession();
    mocks.send.mockReset();
  });

  function render(queryClient = new QueryClient()) {
    queryClient.setQueryData<ThreadData>(queryKey, {
      pages: [{ messages: [], hasMore: false }],
      pageParams: [undefined],
    });
    const hook = renderHook(() => usePendingMessages("test", "main"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });
    return { ...hook, queryClient };
  }

  it("retries a failed send with the same client key and files", async () => {
    mocks.send.mockRejectedValueOnce(new Error("offline"));
    mocks.send.mockImplementationOnce(({ text, clientKey }) =>
      Promise.resolve({
        id: "01900002-0000-7000-8000-0000000000b3",
        author: "user",
        level: "normal",
        text,
        threadId: null,
        clientKey,
        files: [],
        linkCard: null,
        replyTo: null,
        createdAt: new Date(0),
        readAt: null,
        editedAt: null,
      } satisfies MessageDto),
    );
    const { result, queryClient } = render();
    const photo = new File(["x"], "photo.png", { type: "image/png" });

    act(() => {
      result.current.send("Hello", [photo]);
    });
    await waitFor(() => {
      expect(result.current.pending[0]?.state).toBe("failed");
    });
    const failed = result.current.pending[0];
    if (failed === undefined) throw new Error("no pending message");
    act(() => {
      result.current.retry(failed);
    });
    await waitFor(() => {
      expect(result.current.pending).toEqual([]);
    });

    const [first, second] = mocks.send.mock.calls.map(([input]) => input);
    expect(second).toEqual(first);
    expect(first).toEqual({
      text: "Hello",
      clientKey: failed.clientKey,
      files: [photo],
      thread: "main",
    });
    expect(
      queryClient.getQueryData<ThreadData>(queryKey)?.pages[0]?.messages,
    ).toMatchObject([{ text: "Hello", clientKey: failed.clientKey }]);
  });

  it("sends the ID of the quoted message and keeps the quote while it sends", () => {
    mocks.send.mockReturnValue(new Promise(() => undefined));
    const { result } = render();
    const quote = {
      id: "01900002-0000-7000-8000-000000000000",
      author: "assistant" as const,
      excerpt: "Dinner at 7?",
      threadId: null,
      file: null,
    };

    act(() => {
      result.current.send("Yes", [], quote);
    });

    expect(result.current.pending[0]?.replyTo).toEqual(quote);
    expect(mocks.send.mock.calls[0]?.[0]).toMatchObject({
      text: "Yes",
      replyTo: quote.id,
    });
  });

  it("removes a discarded message", async () => {
    mocks.send.mockRejectedValueOnce(new Error("offline"));
    const { result } = render();

    act(() => {
      result.current.send("Hello");
    });
    await waitFor(() => {
      expect(result.current.pending[0]?.state).toBe("failed");
    });
    const failed = result.current.pending[0];
    if (failed === undefined) throw new Error("no pending message");
    act(() => {
      result.current.discard(failed);
    });

    expect(result.current.pending).toEqual([]);
  });

  it("keeps a failed send after the chat unmounts", async () => {
    mocks.send.mockRejectedValueOnce(new Error("offline"));
    const queryClient = new QueryClient();
    const first = render(queryClient);
    act(() => {
      first.result.current.send("Hello");
    });
    first.unmount();

    const second = render(queryClient);

    await waitFor(() => {
      expect(second.result.current.pending).toMatchObject([
        { text: "Hello", state: "failed" },
      ]);
    });
  });

  it("stores a message that finishes after the chat unmounts", async () => {
    const sent = Promise.withResolvers<MessageDto>();
    mocks.send.mockReturnValueOnce(sent.promise);
    const queryClient = new QueryClient();
    const first = render(queryClient);
    act(() => {
      first.result.current.send("Hello");
    });
    first.unmount();

    const clientKey =
      mocks.send.mock.calls[0]?.[0].clientKey ?? "missing client key";
    sent.resolve({
      id: "01900002-0000-7000-8000-0000000000b3",
      author: "user",
      level: "normal",
      text: "Hello",
      threadId: null,
      clientKey,
      files: [],
      linkCard: null,
      replyTo: null,
      createdAt: new Date(0),
      readAt: null,
      editedAt: null,
    });

    await waitFor(() => {
      expect(
        queryClient.getQueryData<ThreadData>(queryKey)?.pages[0]?.messages,
      ).toMatchObject([{ text: "Hello", clientKey }]);
    });
    const second = render(queryClient);
    expect(second.result.current.pending).toEqual([]);
  });
});
