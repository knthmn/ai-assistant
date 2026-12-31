import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { MessageDto } from "@/definitions/message.defn";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import {
  anyUnread,
  attachments,
  cancelReply,
  clearChatSession,
  moveDraftToMain,
  swapDraft,
  onSignedOutElsewhere,
  scrollPositions,
  setDraft,
  setReplyFailure,
  signOutChatSession,
  selectMessages,
  startReply,
  toggleSelected,
  useAttachmentItems,
  useDraft,
  useReplyFailure,
  useReplyTarget,
  useSelectedMessages,
} from "./chatSession";

describe("chat session", () => {
  afterEach(() => {
    clearChatSession();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("restores both ordinary drafts after moving text into an occupied Main chat", () => {
    setDraft("main", "Before");
    setDraft("gone", "Moved");
    moveDraftToMain("gone");
    const stored = Object.entries(window.localStorage);
    clearChatSession();
    for (const [key, value] of stored)
      window.localStorage.setItem(key, String(value));
    const draft = renderHook(() => useDraft("main"));
    expect(draft.result.current).toBe("Moved");
    act(() => {
      swapDraft("main");
    });
    expect(draft.result.current).toBe("Before");
  });

  it("keeps ordinary text moved from an unavailable thread across reloads", () => {
    setDraft("gone", "Unsent");
    moveDraftToMain("gone");
    expect(window.localStorage.getItem("chat-draft:gone")).toBeNull();
    expect(window.localStorage.getItem("chat-draft:main")).toBe("Unsent");
    setDraft("main", "Unsent in Main");
    expect(window.localStorage.getItem("chat-draft:main")).toBe(
      "Unsent in Main",
    );
  });

  it("keeps a message selection per chat and clears it on sign-out", () => {
    const { result } = renderHook(() => useSelectedMessages("a"));

    act(() => {
      selectMessages("a", ["1"]);
      toggleSelected("a", "2");
      toggleSelected("a", "1");
    });

    expect([...result.current]).toEqual(["2"]);
    expect(renderHook(() => useSelectedMessages("b")).result.current.size).toBe(
      0,
    );
    act(() => {
      signOutChatSession();
    });
    expect(result.current.size).toBe(0);
  });

  it("keeps a draft per chat in local storage", () => {
    const { result } = renderHook(() => useDraft("a"));

    act(() => {
      setDraft("a", "Hello");
    });

    expect(result.current).toBe("Hello");
    expect(window.localStorage.getItem("chat-draft:a")).toBe("Hello");
    expect(renderHook(() => useDraft("b")).result.current).toBe("");
  });

  it("keeps a reply target per chat until it is cancelled or the session clears", () => {
    const message: MessageDto = {
      id: "0198f2a0-0000-7000-8000-0000000000aa",
      author: "user",
      level: "normal",
      text: "",
      threadId: "0198f2a0-0000-7000-8000-0000000000cc",
      clientKey: null,
      files: [
        {
          id: "0198f2a0-0000-7000-8000-0000000000f1",
          name: "a.pdf",
          size: 1,
          mediaType: "application/pdf",
          width: null,
          height: null,
        },
      ],
      linkCard: null,
      replyTo: null,
      createdAt: new Date(0),
      readAt: null,
      editedAt: null,
    };
    const a = renderHook(() => useReplyTarget("a"));
    const b = renderHook(() => useReplyTarget("b"));

    act(() => {
      startReply("a", message);
    });

    expect(a.result.current).toEqual({
      id: message.id,
      author: "user",
      excerpt: "",
      threadId: message.threadId,
      file: message.files[0],
    });
    expect(b.result.current).toBeUndefined();

    act(() => {
      cancelReply("a");
    });
    expect(a.result.current).toBeUndefined();

    act(() => {
      startReply("b", message);
      clearChatSession();
    });
    expect(b.result.current).toBeUndefined();
  });

  it("reads a draft stored before the page loaded", () => {
    window.localStorage.setItem("chat-draft:stored", "From before");

    expect(renderHook(() => useDraft("stored")).result.current).toBe(
      "From before",
    );
  });

  it("removes an empty draft from local storage", () => {
    setDraft("a", "Hello");
    setDraft("a", "");

    expect(window.localStorage.getItem("chat-draft:a")).toBeNull();
  });

  it("keeps drafts in memory when local storage fails", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });

    setDraft("a", "Hello");

    expect(renderHook(() => useDraft("a")).result.current).toBe("Hello");
    expect(renderHook(() => useDraft("unread")).result.current).toBe("");
  });

  it("clears the chat session when another tab signs out", async () => {
    const handler = vi.fn();
    const stop = onSignedOutElsewhere(handler);
    setDraft("a", "Hello");
    const other = new BroadcastChannel("chat-session");

    other.postMessage("signed-out");
    await vi.waitFor(() => {
      expect(handler).toHaveBeenCalledTimes(1);
    });
    expect(renderHook(() => useDraft("a")).result.current).toBe("");
    other.close();
    stop();
  });

  it("tells other tabs about a sign-out", async () => {
    const received = vi.fn();
    const other = new BroadcastChannel("chat-session");
    other.addEventListener("message", (event) => {
      received(event.data);
    });
    setDraft("a", "Hello");

    signOutChatSession();

    expect(window.localStorage.getItem("chat-draft:a")).toBeNull();
    await vi.waitFor(() => {
      expect(received).toHaveBeenCalledWith("signed-out");
    });
    other.close();
  });

  it("clears everything on sign-out", () => {
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { revokeObjectURL });
    window.localStorage.setItem("other", "kept");
    setDraft("a", "Hello");
    window.localStorage.setItem("chat-draft:b", "Other chat");
    attachments.set("a", [
      { key: "1", file: new File(["x"], "x.png"), previewUrl: "blob:1" },
    ]);
    setReplyFailure("message");
    scrollPositions.set("a", { atBottom: true });

    clearChatSession();

    expect(window.localStorage.getItem("chat-draft:a")).toBeNull();
    expect(window.localStorage.getItem("chat-draft:b")).toBeNull();
    expect(window.localStorage.getItem("other")).toBe("kept");
    expect(renderHook(() => useDraft("a")).result.current).toBe("");
    expect(renderHook(() => useAttachmentItems("a")).result.current).toEqual(
      [],
    );
    expect(renderHook(() => useReplyFailure()).result.current).toBeUndefined();
    expect(scrollPositions.size).toBe(0);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:1");
    Reflect.deleteProperty(URL, "revokeObjectURL");
  });
});

describe("anyUnread", () => {
  function thread(unread: boolean, archivedAt: Date | null) {
    return {
      id: "0198f2a0-0000-7000-8000-0000000000aa",
      unread,
      archivedAt,
    } as ThreadSummaryDto;
  }

  it("counts main and open threads, but not archived threads", () => {
    expect(anyUnread(undefined)).toBe(false);
    expect(anyUnread({ mainUnread: true, threads: [] })).toBe(true);
    expect(
      anyUnread({ mainUnread: false, threads: [thread(true, null)] }),
    ).toBe(true);
    expect(
      anyUnread({ mainUnread: false, threads: [thread(true, new Date(0))] }),
    ).toBe(false);
  });
});
