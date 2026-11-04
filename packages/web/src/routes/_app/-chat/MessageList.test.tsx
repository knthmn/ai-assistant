import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { MessageDto } from "@/definitions/message.defn";

import { clearChatSession, scrollPositions } from "./chatSession";
import { MessageList } from "./MessageList";

const resizeCallbacks: (() => void)[] = [];

class FakeResizeObserver {
  constructor(callback: () => void) {
    resizeCallbacks.push(callback);
  }
  observe() {
    return undefined;
  }
  disconnect() {
    return undefined;
  }
}

function geometry(tops: Record<string, number>, viewTop = 100) {
  return vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: Element) {
      const id = this.getAttribute("data-message-id");
      const top = id === null ? viewTop : (tops[id] ?? 0);
      return { top, bottom: top + 50 } as DOMRect;
    });
}

function scrollableElements() {
  const names = ["scrollTop", "scrollHeight", "clientHeight"] as const;
  const originals = names.map((name) => ({
    name,
    descriptor: Object.getOwnPropertyDescriptor(Element.prototype, name),
  }));
  const values = new WeakMap<Element, number>();
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get(this: Element) {
      return values.get(this) ?? 0;
    },
    set(this: Element, value: number) {
      values.set(this, value);
    },
  });
  Object.defineProperty(Element.prototype, "scrollHeight", {
    configurable: true,
    get: () => 2000,
  });
  Object.defineProperty(Element.prototype, "clientHeight", {
    configurable: true,
    get: () => 400,
  });
  return () => {
    for (const { name, descriptor } of originals) {
      if (descriptor === undefined) {
        Reflect.deleteProperty(Element.prototype, name);
      } else {
        Object.defineProperty(Element.prototype, name, descriptor);
      }
    }
  };
}

function scrollSize(element: HTMLElement, scrollHeight: number) {
  Object.defineProperty(element, "scrollHeight", {
    configurable: true,
    value: scrollHeight,
  });
  Object.defineProperty(element, "clientHeight", {
    configurable: true,
    value: 400,
  });
}

function message(id: string, author: MessageDto["author"]): MessageDto {
  return {
    id,
    author,
    level: "normal",
    text: `Message ${id}`,
    threadId: null,
    clientKey: null,
    files: [],
    linkCard: null,
    createdAt: new Date(0),
    readAt: null,
  };
}

const messages = [message("0001", "user"), message("0002", "assistant")];

function renderList(
  focusMessageId: string | undefined,
  onFocused = vi.fn(),
  extra: Partial<ComponentProps<typeof MessageList>> = {},
) {
  return render(
    <MessageList
      {...extra}
      scrollKey="test"
      messages={messages}
      pending={[]}
      replyFailed={false}
      hasOlder={false}
      olderFailed={false}
      loadingOlder={false}
      onLoadOlder={vi.fn()}
      onRetry={vi.fn()}
      onDiscard={vi.fn()}
      onJumpToLatest={vi.fn()}
      focusMessageId={focusMessageId}
      onMessageFocused={onFocused}
    />,
    { wrapper: ComponentTestingProvider },
  );
}

describe("MessageList", () => {
  const scrollIntoView = vi.fn();
  let restoreScrollTop: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    scrollIntoView.mockReset();
    Element.prototype.scrollIntoView = scrollIntoView;
    resizeCallbacks.length = 0;
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    restoreScrollTop?.();
    restoreScrollTop = undefined;
    clearChatSession();
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  it("scrolls to and briefly highlights the focused message", () => {
    const onFocused = vi.fn();
    renderList("0002", onFocused);
    const article = screen
      .getByText("Message 0002")
      .closest("[data-message-id]");

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.contexts[0]).toBe(article);
    expect(onFocused).toHaveBeenCalledTimes(1);
    expect(article).toHaveFocus();
    expect(article).toHaveClass("ring-2");
    act(() => {
      (article as HTMLElement).blur();
    });
    expect(article).not.toHaveAttribute("tabindex");

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(article).not.toHaveClass("ring-2");
  });

  it("highlights a focused user message", () => {
    renderList("0001");

    const article = screen
      .getByText("Message 0001")
      .closest("[data-message-id]");
    expect(article).toHaveClass("ring-2");
    expect(article).toHaveFocus();
  });

  it("shows one time for messages from one author in the same minute", () => {
    render(
      <MessageList
        scrollKey="test"
        messages={[
          message("0001", "user"),
          message("0002", "user"),
          message("0003", "assistant"),
        ]}
        pending={[]}
        replyFailed={false}
        hasOlder={false}
        olderFailed={false}
        loadingOlder={false}
        onLoadOlder={vi.fn()}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
        onJumpToLatest={vi.fn()}
      />,
      { wrapper: ComponentTestingProvider },
    );

    const timed = Array.from(document.querySelectorAll("[data-message-id]"))
      .filter((article) => article.querySelector("time") !== null)
      .map((article) => article.getAttribute("data-message-id"));
    expect(timed).toEqual(["0002", "0003"]);
  });

  it("reports the newest message as seen when it is on screen", () => {
    const onLatestSeen = vi.fn();
    renderList(undefined, vi.fn(), { onLatestSeen });

    expect(onLatestSeen).toHaveBeenLastCalledWith("0002");
  });

  it("gives the message toolbars one tab stop and moves with arrow keys", () => {
    renderList(undefined, vi.fn(), { onMove: vi.fn() });
    const [first, second] = screen.getAllByRole("button", {
      name: "Move to thread",
    });

    expect(first).toHaveAttribute("tabindex", "-1");
    expect(second).toHaveAttribute("tabindex", "0");
    act(() => {
      second?.focus();
    });
    fireEvent.keyDown(second as HTMLElement, { key: "ArrowUp" });

    expect(first).toHaveFocus();
    expect(first).toHaveAttribute("tabindex", "0");
    expect(second).toHaveAttribute("tabindex", "-1");
  });

  it("does not scroll without a focused message", () => {
    renderList(undefined);

    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("restores a saved anchor and keeps it while content above grows", () => {
    scrollPositions.set("test", {
      atBottom: false,
      anchorId: "0002",
      offset: 20,
    });
    const tops = { "0001": 200, "0002": 300 };
    geometry(tops);
    restoreScrollTop = scrollableElements();

    renderList(undefined);
    const scroller = screen.getByRole("region", { name: "Messages" });

    expect(scroller.scrollTop).toBe(180);
    expect(
      screen.getByRole("button", { name: "Jump to latest" }),
    ).toBeVisible();

    tops["0002"] = 350;
    act(() => {
      for (const callback of resizeCallbacks) callback();
    });
    expect(scroller.scrollTop).toBe(410);

    scroller.dispatchEvent(new Event("wheel"));
    tops["0002"] = 400;
    act(() => {
      for (const callback of resizeCallbacks) callback();
    });
    expect(scroller.scrollTop).toBe(410);
  });

  it("saves the anchor when the list unmounts before the next frame", () => {
    geometry({ "0001": 50, "0002": 120 });
    const { unmount } = renderList(undefined);
    const scroller = screen.getByRole("region", { name: "Messages" });
    scrollSize(scroller, 2000);
    scroller.scrollTop = 300;

    act(() => {
      scroller.dispatchEvent(new Event("scroll"));
    });
    unmount();

    expect(scrollPositions.get("test")).toEqual({
      atBottom: false,
      anchorId: "0002",
      offset: 20,
    });
  });

  it("goes to the bottom on a send after a restore", () => {
    scrollPositions.set("test", {
      atBottom: false,
      anchorId: "0002",
      offset: 20,
    });
    geometry({ "0001": 200, "0002": 300 });
    restoreScrollTop = scrollableElements();
    const { rerender } = renderList(undefined);
    const scroller = screen.getByRole("region", { name: "Messages" });
    expect(scroller.scrollTop).toBe(180);

    rerender(
      <MessageList
        scrollKey="test"
        messages={messages}
        pending={[
          {
            clientKey: "sent",
            thread: "main",
            text: "New",
            files: [],
            state: "sending",
          },
        ]}
        replyFailed={false}
        hasOlder={false}
        olderFailed={false}
        loadingOlder={false}
        onLoadOlder={vi.fn()}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
        onJumpToLatest={vi.fn()}
      />,
    );
    act(() => {
      for (const callback of resizeCallbacks) callback();
    });

    expect(scroller.scrollTop).toBe(2000);
  });

  it("stays at the bottom when content grows", () => {
    restoreScrollTop = scrollableElements();
    renderList(undefined);
    const scroller = screen.getByRole("region", { name: "Messages" });
    expect(scroller.scrollTop).toBe(2000);

    Object.defineProperty(scroller, "scrollHeight", {
      configurable: true,
      value: 2300,
    });
    act(() => {
      for (const callback of resizeCallbacks) callback();
    });

    expect(scroller.scrollTop).toBe(2300);
  });

  it("releases a restored anchor when focus moves into the messages", () => {
    scrollPositions.set("test", {
      atBottom: false,
      anchorId: "0002",
      offset: 20,
    });
    const tops = { "0001": 200, "0002": 300 };
    geometry(tops);
    restoreScrollTop = scrollableElements();
    renderList(undefined);
    const scroller = screen.getByRole("region", { name: "Messages" });

    scroller.dispatchEvent(new FocusEvent("focusin"));
    tops["0002"] = 400;
    act(() => {
      for (const callback of resizeCallbacks) callback();
    });

    expect(scroller.scrollTop).toBe(180);
  });

  it("releases a restored anchor when the user scrolls by other means", () => {
    scrollPositions.set("test", {
      atBottom: false,
      anchorId: "0002",
      offset: 20,
    });
    const tops = { "0001": 200, "0002": 300 };
    geometry(tops);
    restoreScrollTop = scrollableElements();
    renderList(undefined);
    const scroller = screen.getByRole("region", { name: "Messages" });

    scroller.scrollTop = 500;
    act(() => {
      scroller.dispatchEvent(new Event("scroll"));
    });
    tops["0002"] = 400;
    act(() => {
      for (const callback of resizeCallbacks) callback();
    });

    expect(scroller.scrollTop).toBe(500);
  });

  it("marks every read user message", () => {
    const read = (id: string) => ({
      ...message(id, "user"),
      readAt: new Date(1),
    });
    render(
      <MessageList
        scrollKey="test"
        messages={[
          read("0001"),
          read("0002"),
          message("0003", "user"),
          message("0004", "assistant"),
          read("0005"),
        ]}
        pending={[]}
        replyFailed={false}
        hasOlder={false}
        olderFailed={false}
        loadingOlder={false}
        onLoadOlder={vi.fn()}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
        onJumpToLatest={vi.fn()}
      />,
      { wrapper: ComponentTestingProvider },
    );

    const marked = screen
      .getAllByText("Read")
      .map((mark) => mark.closest("article")?.getAttribute("data-message-id"));
    expect(marked).toEqual(["0001", "0002", "0005"]);
    const unread = document.querySelector('[data-message-id="0003"]');
    expect(unread).not.toBeNull();
    expect(within(unread as HTMLElement).queryByText("Read")).toBeNull();
  });
});
