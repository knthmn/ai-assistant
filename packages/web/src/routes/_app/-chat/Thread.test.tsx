import { act, render, screen } from "@testing-library/react";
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

import { Thread } from "./Thread";

function message(id: string, author: MessageDto["author"]): MessageDto {
  return {
    id,
    author,
    level: "normal",
    text: `Message ${id}`,
    clientKey: null,
    files: [],
    createdAt: new Date(0),
  };
}

const messages = [message("0001", "user"), message("0002", "assistant")];

function renderThread(focusMessageId: string | undefined, onFocused = vi.fn()) {
  return render(
    <Thread
      messages={messages}
      pending={[]}
      working={false}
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

describe("Thread", () => {
  const scrollIntoView = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    scrollIntoView.mockReset();
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  it("scrolls to and briefly highlights the focused message", () => {
    const onFocused = vi.fn();
    renderThread("0002", onFocused);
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
    renderThread("0001");

    const article = screen
      .getByText("Message 0001")
      .closest("[data-message-id]");
    expect(article).toHaveClass("ring-2");
    expect(article).toHaveFocus();
  });

  it("shows one time for messages from one author in the same minute", () => {
    render(
      <Thread
        messages={[
          message("0001", "user"),
          message("0002", "user"),
          message("0003", "assistant"),
        ]}
        pending={[]}
        working={false}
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

  it("does not scroll without a focused message", () => {
    renderThread(undefined);

    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
