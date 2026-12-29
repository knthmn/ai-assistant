import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { MessageDto } from "@/definitions/message.defn";

import {
  attachments,
  clearChatSession,
  finishDraft,
  setDraft,
  swapDraft,
  useDraft,
  useDraftRecovery,
} from "./chatSession";
import { messagesOptions } from "./chatView";
import { type ThreadData, visiblePending } from "./threadData";
import { usePendingMessages } from "./usePendingMessages";

const mocks = vi.hoisted(() => ({
  delivery: vi.fn<() => Promise<MessageDto | null>>(),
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
  client: { chat: mocks },
}));

const queryKey = messagesOptions("main").queryKey;

describe("usePendingMessages", () => {
  afterEach(() => {
    cleanup();
    clearChatSession();
    mocks.send.mockReset();
    mocks.delivery.mockReset();
    vi.unstubAllGlobals();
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

  it("undoes discard only until the next send in this chat", async () => {
    const { result, failed } = await failedSend();
    act(() => {
      result.current.discard(failed);
    });
    const discarded = result.current.pending[0];
    if (discarded === undefined) throw new Error("missing undo");
    expect(discarded.state).toBe("discarded");
    act(() => {
      result.current.discard(discarded);
    });
    const undone = result.current.pending[0];
    expect(undone).toEqual(failed);
    if (undone === undefined) throw new Error("missing message");
    act(() => {
      result.current.discard(undone);
    });
    mocks.send.mockReturnValueOnce(new Promise(() => undefined));
    act(() => {
      result.current.send("Second");
    });
    expect(result.current.pending).toMatchObject([
      { text: "Second", state: "sending" },
    ]);
  });

  async function failedSend() {
    mocks.send.mockRejectedValueOnce(new Error("no response"));
    const hook = render();
    act(() => {
      hook.result.current.send("First", [new File(["text"], "file.txt")]);
    });
    await waitFor(() => {
      expect(hook.result.current.pending[0]?.state).toBe("failed");
    });
    const failed = hook.result.current.pending[0];
    if (failed === undefined) throw new Error("no pending message");
    return { ...hook, failed };
  }

  function storedMessage(clientKey: string) {
    return {
      id: "01900002-0000-7000-8000-0000000000b3",
      clientKey,
      author: "user",
      level: "normal",
      threadId: null,
      files: [],
      linkCard: null,
      replyTo: null,
      text: "First",
      createdAt: new Date(0),
      readAt: null,
      editedAt: null,
    } satisfies MessageDto;
  }

  it.each(["", "Other draft"])(
    "keeps a correction when the original arrives after Edit and the composer contains %j",
    async (other) => {
      const { result, failed, queryClient } = await failedSend();
      const draft = renderHook(() => useDraft("test"));
      const recovery = renderHook(() => useDraftRecovery("test"));
      mocks.delivery.mockResolvedValueOnce(null);
      await act(async () => {
        await result.current.edit(failed, false);
      });
      const original = storedMessage(failed.clientKey);
      const response = Promise.withResolvers<MessageDto>();
      mocks.send.mockReturnValueOnce(response.promise);
      act(() => {
        result.current.send("Updated", failed.files);
        finishDraft("test");
        setDraft("test", other);
      });
      response.resolve(original);
      await waitFor(() => {
        expect(result.current.pending).toEqual([]);
      });
      expect(
        queryClient.getQueryData<ThreadData>(queryKey)?.pages[0]?.messages,
      ).toEqual([original]);
      if (other !== "") {
        expect(draft.result.current).toBe(other);
        expect(recovery.result.current.savedCorrection).toBe(true);
        act(() => {
          swapDraft("test");
        });
      }
      expect(draft.result.current).toBe("Updated");
      expect(attachments.get("test")[0]?.file).toBe(failed.files[0]);
      expect(recovery.result.current.edit?.correction).toBe(true);
      expect(mocks.send).toHaveBeenCalledTimes(2);
      mocks.send.mockReturnValueOnce(new Promise(() => undefined));
      act(() => {
        result.current.send("Updated", failed.files);
        finishDraft("test");
      });
      expect(mocks.send.mock.lastCall?.[0].clientKey).not.toBe(
        failed.clientKey,
      );
      expect(recovery.result.current.edit).toBeUndefined();
    },
  );

  it.each(["Retry", "Edit", "Edit twice", "Delivered", "Unavailable"])(
    "checks ambiguous attachment delivery after an edit: %s",
    async (action) => {
      const { result, failed } = await failedSend();
      mocks.delivery.mockResolvedValueOnce(null);
      await act(async () => {
        await result.current.edit(failed, false);
      });
      const original: MessageDto = {
        ...storedMessage(failed.clientKey),
        files: [
          {
            id: "01900002-0000-7000-8000-0000000000c4",
            name: "file.txt",
            size: 4,
            mediaType: "text/plain",
            width: null,
            height: null,
          },
        ],
      };
      const replacement = new File(["data"], "file.txt");
      vi.spyOn(replacement, "slice").mockReturnValue(
        Object.assign(new Blob(), {
          arrayBuffer: () =>
            Promise.resolve(new TextEncoder().encode("data").buffer),
        }),
      );
      vi.stubGlobal(
        "fetch",
        vi.fn(() =>
          Promise.resolve(
            action === "Unavailable"
              ? new Response(null, { status: 503 })
              : new Response(action === "Delivered" ? "data" : "text"),
          ),
        ),
      );
      mocks.send.mockRejectedValueOnce(new Error("no response"));
      act(() => {
        result.current.send("First", [replacement]);
        finishDraft("test");
      });
      await waitFor(() => {
        expect(result.current.pending[0]?.state).toBe("failed");
      });
      const [entry] = visiblePending([original], result.current.pending);
      if (entry === undefined) throw new Error("correction missing");
      if (action === "Retry") {
        mocks.send.mockResolvedValueOnce({ ...original, filesReplayed: true });
        act(() => {
          result.current.retry(entry);
        });
      } else if (action === "Edit twice") {
        mocks.delivery.mockResolvedValueOnce(null);
        await act(async () => {
          await result.current.edit(entry, false);
        });
        mocks.send.mockResolvedValueOnce({ ...original, filesReplayed: true });
        act(() => {
          result.current.send("First", [replacement]);
          finishDraft("test");
        });
      } else {
        mocks.delivery.mockResolvedValueOnce(original);
        await act(async () => {
          await result.current.edit(entry, false);
        });
      }
      if (action === "Delivered") {
        await waitFor(() => {
          expect(result.current.pending).toEqual([]);
        });
        expect(attachments.get("test")).toEqual([]);
        return;
      }
      if (action === "Unavailable") {
        expect(result.current.pending[0]).toMatchObject({
          state: "failed",
          checkFailed: true,
        });
        expect(attachments.get("test")).toEqual([]);
        return;
      }
      await waitFor(() => {
        expect(attachments.get("test")[0]?.file).toBe(replacement);
      });
      expect(result.current.pending).toEqual([]);
    },
  );

  it("does not insert a historical delivery beyond the cached range", async () => {
    const { result, failed, queryClient } = await failedSend();
    const stored = storedMessage(failed.clientKey);
    const newer = {
      ...stored,
      id: "01900002-0000-7000-8000-0000000000b4",
      clientKey: null,
    };
    queryClient.setQueryData<ThreadData>(queryKey, {
      pages: [{ messages: [newer], hasMore: true }],
      pageParams: [undefined],
    });
    mocks.delivery.mockResolvedValueOnce(stored);
    await act(async () => {
      await result.current.edit(failed, false);
    });
    expect(
      queryClient.getQueryData<ThreadData>(queryKey)?.pages[0]?.messages,
    ).toEqual([newer]);
  });

  it("checks delivery before Edit and uses the stored message instead of opening a duplicate", async () => {
    const { result, failed, queryClient } = await failedSend();
    setDraft("test", "Other");
    const draft = renderHook(() => useDraft("test"));
    const stored = storedMessage(failed.clientKey);
    mocks.delivery.mockResolvedValueOnce(stored);
    await act(async () => {
      expect(await result.current.edit(failed, false)).toBe("sent");
    });
    expect(mocks.delivery).toHaveBeenCalledWith({
      clientKey: failed.clientKey,
    });
    expect(
      queryClient.getQueryData<ThreadData>(queryKey)?.pages[0]?.messages,
    ).toEqual([stored]);
    expect(draft.result.current).toBe("Other");
    await waitFor(() => {
      expect(result.current.pending).toEqual([]);
    });
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed send when delivery cannot be checked and retains the key after editing", async () => {
    const { result, failed } = await failedSend();
    mocks.delivery
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(null);
    await act(async () => {
      await result.current.edit(failed, false);
    });
    const retained = result.current.pending[0];
    expect(retained).toMatchObject({ ...failed, checkFailed: true });
    if (retained === undefined) throw new Error("no pending message");
    expect(renderHook(() => useDraft("test")).result.current).toBe("");
    await act(async () => {
      await result.current.edit(retained, false);
    });
    expect(result.current.pending).toEqual([]);
    expect(attachments.get("test")[0]?.file).toBe(failed.files[0]);
    expect(window.localStorage.getItem("chat-draft:test")).toBeNull();
    mocks.send.mockReturnValueOnce(new Promise(() => undefined));
    act(() => {
      result.current.send("Corrected", failed.files);
    });
    expect(mocks.send.mock.lastCall?.[0]).toMatchObject({
      clientKey: failed.clientKey,
      text: "Corrected",
    });
  });

  it("keeps every draft through multiple failed edits, swaps and restoration after a send", async () => {
    const { result, failed } = await failedSend();
    mocks.send.mockRejectedValueOnce(new Error("no response"));
    act(() => {
      result.current.send("Second");
    });
    await waitFor(() => {
      expect(result.current.pending[1]?.state).toBe("failed");
    });
    const second = result.current.pending[1];
    if (second === undefined) throw new Error("missing message");
    setDraft("test", "Ordinary");
    const draft = renderHook(() => useDraft("test"));
    const saved = renderHook(() => useDraftRecovery("test").saved);
    mocks.delivery.mockResolvedValue(null);
    await act(async () => {
      await result.current.edit(failed, false);
      setDraft("test", "First, corrected");
      await result.current.edit(second, false);
    });
    expect(draft.result.current).toBe("Second");
    expect(saved.result.current?.text).toBe("First, corrected");
    expect(window.localStorage.getItem("chat-draft:test")).toBe("Ordinary");
    act(() => {
      swapDraft("test");
    });
    expect(attachments.get("test")[0]?.file).toBe(failed.files[0]);
    expect(draft.result.current).toBe("First, corrected");
    act(() => {
      finishDraft("test");
    });
    expect(draft.result.current).toBe("");
    expect(saved.result.current?.text).toBe("Ordinary");
    act(() => {
      setDraft("test", "Temporary");
      setDraft("test", "");
    });
    expect(window.localStorage.getItem("chat-draft:test")).toBe("Ordinary");
    act(() => {
      swapDraft("test");
    });
    expect(draft.result.current).toBe("Ordinary");
    expect(saved.result.current?.text).toBe("Second");
    act(() => {
      finishDraft("test");
      swapDraft("test");
    });
    expect(draft.result.current).toBe("Second");
    expect(saved.result.current).toBeUndefined();
    expect(window.localStorage.getItem("chat-draft:test")).toBeNull();
  });

  it("ignores stale retry and discard clicks during an edit check, and does not restore after sign-out", async () => {
    const { result, failed } = await failedSend();
    const check = Promise.withResolvers<null>();
    mocks.delivery.mockReturnValueOnce(check.promise);
    act(() => {
      void result.current.edit(failed, false);
      result.current.retry(failed);
      result.current.discard(failed);
    });
    expect(result.current.pending[0]?.state).toBe("checking");
    expect(mocks.send).toHaveBeenCalledTimes(1);
    await act(async () => {
      clearChatSession();
      check.resolve(null);
      await check.promise;
    });
    expect(result.current.pending).toEqual([]);
    expect(renderHook(() => useDraft("test")).result.current).toBe("");
    expect(attachments.get("test")).toEqual([]);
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
