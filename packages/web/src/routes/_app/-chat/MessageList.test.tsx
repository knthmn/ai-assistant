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
import { clearLiveStatus, receiveLiveStatus } from "./liveStatusStore";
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
    replyTo: null,
    createdAt: new Date(0),
    readAt: null,
    editedAt: null,
  };
}

const THREAD_ID = "01900002-0000-7000-8000-0000000000b3";
const messages = [message("0001", "user"), message("0002", "assistant")];

function renderList(
  focusMessageId: string | undefined,
  onFocused = vi.fn(),
  extra: Partial<ComponentProps<typeof MessageList>> = {},
) {
  return render(
    <MessageList
      scrollKey="test"
      messages={messages}
      pending={[]}
      replyFailed={false}
      hasOlder={false}
      olderFailed={false}
      loadingOlder={false}
      onLoadOlder={vi.fn()}
      onRetry={vi.fn()}
      onEdit={vi.fn()}
      onDiscard={vi.fn()}
      onJumpToLatest={vi.fn()}
      focusMessageId={focusMessageId}
      onMessageFocused={onFocused}
      {...extra}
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

  it.each<[string, boolean, Partial<ComponentProps<typeof MessageList>>]>([
    ["it works for the chat after a partial answer", true, { chat: "main" }],
    ["it works for another chat", false, { chat: THREAD_ID }],
    ["the list is no chat", false, {}],
  ])("shows the working assistant when %s: %s", (_case, shown, extra) => {
    act(() => {
      receiveLiveStatus({
        working: true,
        assistantChats: ["main"],
        agents: [],
      });
    });
    try {
      renderList(undefined, vi.fn(), extra);
      expect(screen.queryAllByText("Assistant is working…")).toHaveLength(
        shown ? 1 : 0,
      );
    } finally {
      act(clearLiveStatus);
    }
  });

  it.each([
    ["older", false, 1],
    ["newer", true, -1],
  ])(
    "with an agent row and an %s user message, shows the assistant: %s",
    (_case, shown, offset) => {
      const asked = message("0001", "user");
      act(() => {
        receiveLiveStatus({
          working: true,
          assistantChats: ["main"],
          agents: [
            {
              id: "flights",
              name: "flights",
              chat: "main",
              title: "Comparing flights",
              step: null,
              detail: null,
              startedAt: new Date(asked.createdAt.getTime() + offset),
              reporting: false,
            },
          ],
        });
      });
      try {
        renderList(undefined, vi.fn(), {
          chat: "main",
          messages: [asked, message("0002", "assistant")],
        });
        expect(screen.getByText("Comparing flights")).toBeInTheDocument();
        expect(screen.queryAllByText("Assistant is working…")).toHaveLength(
          shown ? 1 : 0,
        );
      } finally {
        act(clearLiveStatus);
      }
    },
  );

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

  it("marks search matches and scrolls to the current one without moving focus", () => {
    const onFocused = vi.fn();
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    renderList("0002", onFocused, {
      focusMode: "scroll",
      search: { pattern: /message/giu, currentId: "0002" },
    });

    const marks = screen.getAllByText("Message");
    expect(marks.map((mark) => mark.tagName)).toEqual(["MARK", "MARK"]);
    const [other, current] = marks;
    expect(current?.className).toContain("bg-match-current");
    expect(other?.className).not.toContain("bg-match-current");
    expect(scrollIntoView.mock.contexts[0]).toBe(current);
    expect(onFocused).toHaveBeenCalledTimes(1);
    expect(input).toHaveFocus();
    expect(current?.closest("[data-message-id]")).not.toHaveClass("ring-2");
    input.remove();
  });

  it("shows the time under each message", () => {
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
        onEdit={vi.fn()}
        onDiscard={vi.fn()}
        onJumpToLatest={vi.fn()}
      />,
      { wrapper: ComponentTestingProvider },
    );

    const timed = Array.from(document.querySelectorAll("[data-message-id]"))
      .filter((article) => article.querySelector("time") !== null)
      .map((article) => article.getAttribute("data-message-id"));
    expect(timed).toEqual(["0001", "0002", "0003"]);
  });

  it("reports the newest message as seen when it is on screen", () => {
    const onLatestSeen = vi.fn();
    renderList(undefined, vi.fn(), { onLatestSeen });

    expect(onLatestSeen).toHaveBeenLastCalledWith("0002");
  });

  it("gives the message toolbars one tab stop and moves with arrow keys", () => {
    renderList(undefined, vi.fn(), { onMove: vi.fn() });
    const [first, second] = screen.getAllByRole("button", { name: "Copy" });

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

  it("toggles a message from its row or its checkbox in selection mode", () => {
    const onToggle = vi.fn<(messageId: string) => void>();
    renderList(undefined, vi.fn(), {
      onMove: vi.fn(),
      selection: { selected: new Set(["0001"]), onToggle },
    });

    expect(screen.queryByRole("toolbar")).toBeNull();
    const mine = screen.getByRole("checkbox", {
      name: "Select your message: Message 0001",
    });
    const theirs = screen.getByRole("checkbox", {
      name: "Select the assistant's message: Message 0002",
    });
    expect(mine).toBeChecked();
    expect(theirs).not.toBeChecked();

    fireEvent.click(screen.getByText("Message 0002"));
    expect(onToggle).toHaveBeenLastCalledWith("0002");
    fireEvent.click(mine);
    expect(onToggle).toHaveBeenLastCalledWith("0001");
    expect(onToggle).toHaveBeenCalledTimes(2);
  });

  it("focuses the selected message's checkbox when selection starts", () => {
    const { rerender } = renderList(undefined);
    rerender(
      <MessageList
        scrollKey="test"
        messages={messages}
        pending={[]}
        replyFailed={false}
        hasOlder={false}
        olderFailed={false}
        loadingOlder={false}
        onLoadOlder={vi.fn()}
        onRetry={vi.fn()}
        onEdit={vi.fn()}
        onDiscard={vi.fn()}
        onJumpToLatest={vi.fn()}
        selection={{ selected: new Set(["0002"]), onToggle: vi.fn() }}
      />,
    );

    expect(
      screen.getByRole("checkbox", {
        name: "Select the assistant's message: Message 0002",
      }),
    ).toHaveFocus();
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

  it("keeps a restored anchor when the loaded messages shift", () => {
    scrollPositions.set("test", {
      atBottom: false,
      anchorId: "0002",
      offset: 20,
    });
    const tops: Record<string, number> = { "0001": 200, "0002": 300 };
    geometry(tops);
    restoreScrollTop = scrollableElements();
    const { rerender } = renderList(undefined);
    const scroller = screen.getByRole("region", { name: "Messages" });
    expect(scroller.scrollTop).toBe(180);

    tops["0002"] = 230;
    rerender(
      <MessageList
        scrollKey="test"
        messages={[message("0002", "assistant"), message("0003", "user")]}
        pending={[]}
        replyFailed={false}
        hasOlder={false}
        olderFailed={false}
        loadingOlder={false}
        onLoadOlder={vi.fn()}
        onRetry={vi.fn()}
        onEdit={vi.fn()}
        onDiscard={vi.fn()}
        onJumpToLatest={vi.fn()}
      />,
    );

    expect(scroller.scrollTop).toBe(290);
  });

  it("keeps a restored anchor when the oldest message leaves the page", () => {
    scrollPositions.set("test", {
      atBottom: false,
      anchorId: "0002",
      offset: 20,
    });
    const tops: Record<string, number> = { "0001": 200, "0002": 300 };
    geometry(tops);
    restoreScrollTop = scrollableElements();
    const { rerender } = renderList(undefined);
    const scroller = screen.getByRole("region", { name: "Messages" });
    expect(scroller.scrollTop).toBe(180);

    tops["0002"] = 230;
    rerender(
      <MessageList
        scrollKey="test"
        messages={[message("0002", "assistant")]}
        pending={[]}
        replyFailed={false}
        hasOlder={false}
        olderFailed={false}
        loadingOlder={false}
        onLoadOlder={vi.fn()}
        onRetry={vi.fn()}
        onEdit={vi.fn()}
        onDiscard={vi.fn()}
        onJumpToLatest={vi.fn()}
      />,
    );

    expect(scroller.scrollTop).toBe(290);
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
            replyTo: null,
            state: "sending",
          },
        ]}
        replyFailed={false}
        hasOlder={false}
        olderFailed={false}
        loadingOlder={false}
        onLoadOlder={vi.fn()}
        onRetry={vi.fn()}
        onEdit={vi.fn()}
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
        onEdit={vi.fn()}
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

  it("keeps the message elements when the new messages divider goes away", () => {
    const shown = [
      message("0001", "assistant"),
      message("0002", "assistant"),
      message("0003", "assistant"),
    ];
    const { rerender } = renderList(undefined, vi.fn(), {
      messages: shown,
      unreadAfter: "0001",
    });
    const before = document.querySelector('[data-message-id="0003"]');
    expect(screen.getByText("New messages")).toBeVisible();

    rerender(
      <MessageList
        scrollKey="test"
        messages={shown}
        pending={[]}
        replyFailed={false}
        hasOlder={false}
        olderFailed={false}
        loadingOlder={false}
        onLoadOlder={vi.fn()}
        onRetry={vi.fn()}
        onEdit={vi.fn()}
        onDiscard={vi.fn()}
        onJumpToLatest={vi.fn()}
      />,
    );

    expect(screen.queryByText("New messages")).toBeNull();
    expect(document.querySelector('[data-message-id="0003"]')).toBe(before);
  });

  it("renames the day at midnight", () => {
    vi.setSystemTime(new Date(2026, 2, 2, 23, 59));
    renderList(undefined, vi.fn(), {
      messages: [
        { ...message("0001", "user"), createdAt: new Date(2026, 2, 2, 23, 0) },
      ],
    });
    expect(screen.getByText("Today")).toBeVisible();

    act(() => {
      vi.advanceTimersByTime(2 * 60 * 1000);
    });

    expect(screen.getByText("Yesterday")).toBeVisible();
  });

  it("shows today above a pending message on a new day", () => {
    vi.setSystemTime(new Date(2026, 2, 3, 9, 0));
    renderList(undefined, vi.fn(), {
      messages: [
        { ...message("0001", "user"), createdAt: new Date(2026, 2, 2, 23, 0) },
      ],
      pending: [
        {
          clientKey: "sent",
          thread: "main",
          text: "New",
          files: [],
          replyTo: null,
          state: "sending",
        },
      ],
    });

    expect(screen.getByText("Yesterday")).toBeVisible();
    expect(screen.getByText("Today")).toBeVisible();
  });

  describe("jump to latest", () => {
    const scrollTo = vi.fn();

    beforeEach(() => {
      scrollTo.mockReset();
      Element.prototype.scrollTo =
        scrollTo as typeof Element.prototype.scrollTo;
      vi.stubGlobal("matchMedia", () => ({ matches: true }));
      restoreScrollTop = scrollableElements();
    });

    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, "scrollTo");
    });

    function list(
      shown: MessageDto[],
      extra: Partial<ComponentProps<typeof MessageList>> = {},
    ) {
      return (
        <MessageList
          scrollKey="test"
          messages={shown}
          pending={[]}
          replyFailed={false}
          hasOlder={false}
          olderFailed={false}
          loadingOlder={false}
          onLoadOlder={vi.fn()}
          onRetry={vi.fn()}
          onEdit={vi.fn()}
          onDiscard={vi.fn()}
          onJumpToLatest={vi.fn()}
          {...extra}
        />
      );
    }

    function scrollList(scroller: HTMLElement, top: number) {
      scroller.scrollTop = top;
      act(() => {
        scroller.dispatchEvent(new Event("scroll"));
      });
    }

    it("shows only when the newest message is more than a screen away", () => {
      render(list(messages), { wrapper: ComponentTestingProvider });
      const scroller = screen.getByRole("region", { name: "Messages" });

      scrollList(scroller, 1300);
      expect(
        screen.queryByRole("button", { name: /Jump to latest/ }),
      ).toBeNull();

      scrollList(scroller, 1100);
      expect(
        screen.getByRole("button", { name: "Jump to latest" }),
      ).toBeVisible();

      scrollList(scroller, 1600);
      expect(
        screen.queryByRole("button", { name: /Jump to latest/ }),
      ).toBeNull();
    });

    it("counts the messages that arrived since the user scrolled away", () => {
      const { rerender } = render(list(messages), {
        wrapper: ComponentTestingProvider,
      });
      const scroller = screen.getByRole("region", { name: "Messages" });
      scrollList(scroller, 500);

      rerender(
        list([
          ...messages,
          message("0003", "assistant"),
          message("0004", "assistant"),
        ]),
      );

      expect(
        screen.getByRole("button", { name: "Jump to latest, 2 new messages" }),
      ).toBeVisible();

      scrollList(scroller, 1600);
      scrollList(scroller, 500);
      expect(
        screen.getByRole("button", { name: "Jump to latest" }),
      ).toBeVisible();
    });

    function dividerGeometry(dividerTop: number) {
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
        function (this: Element) {
          const top = this.hasAttribute("data-unread-divider")
            ? dividerTop
            : 100;
          return { top, bottom: top + 400 } as DOMRect;
        },
      );
    }

    it("goes to the new messages divider first when it is below the view", () => {
      const onJumpToLatest = vi.fn();
      render(list(messages, { unreadAfter: "0001", onJumpToLatest }), {
        wrapper: ComponentTestingProvider,
      });
      const scroller = screen.getByRole("region", { name: "Messages" });
      expect(screen.getByText("New messages")).toBeVisible();
      scrollList(scroller, 200);
      dividerGeometry(900);

      fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));

      expect(scrollTo).toHaveBeenLastCalledWith({
        top: 200 + 900 - 100 - 64,
        behavior: "auto",
      });
      expect(onJumpToLatest).not.toHaveBeenCalled();
    });

    it("goes to the bottom when the divider is already passed", () => {
      const onJumpToLatest = vi.fn();
      render(list(messages, { unreadAfter: "0001", onJumpToLatest }), {
        wrapper: ComponentTestingProvider,
      });
      const scroller = screen.getByRole("region", { name: "Messages" });
      scrollList(scroller, 200);
      dividerGeometry(50);

      fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));

      expect(scrollTo).toHaveBeenLastCalledWith({
        top: 2000,
        behavior: "auto",
      });
      expect(onJumpToLatest).toHaveBeenCalledTimes(1);
    });
  });
});
