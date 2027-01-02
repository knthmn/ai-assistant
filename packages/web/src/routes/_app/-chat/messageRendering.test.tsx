// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { MessageDto } from "@/definitions/message.defn";

import { ChatPane } from "./ChatPane";
import { messagesOptions, threadsOptions } from "./chatView";
import { MessageList } from "./MessageList";
import { insertMessage, type ThreadData, threadMessages } from "./threadData";

const rendered = vi.hoisted((): string[] => []);

vi.mock("@/components/Markdown", () => ({
  Markdown: ({ text }: { text: string }) => {
    rendered.push(text);
    return <p>{text}</p>;
  },
}));

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function message(id: string): MessageDto {
  return {
    id,
    author: "assistant",
    level: "normal",
    text: `Message ${id}`,
    threadId: null,
    clientKey: null,
    files: [],
    linkCard: null,
    replyTo: null,
    createdAt: new Date("2026-07-01T10:00:00Z"),
    readAt: null,
    editedAt: null,
  };
}

const data: ThreadData = {
  pages: [{ messages: ["3", "2", "1"].map(message), hasMore: false }],
  pageParams: [undefined],
};

const handlers = {
  onLoadOlder: vi.fn(),
  onRetry: vi.fn(),
  onEdit: vi.fn(),
  onDiscard: vi.fn(),
  onJumpToLatest: vi.fn(),
  onMessageFocused: vi.fn(),
  onReply: vi.fn(),
  onMove: vi.fn(),
  onSelect: vi.fn(),
  onInfo: vi.fn<(message: MessageDto) => void>(),
};

function list(
  messages: MessageDto[],
  extra: Partial<ComponentProps<typeof MessageList>> = {},
) {
  return (
    <MessageList
      scrollKey="rendering"
      messages={messages}
      pending={[]}
      replyFailed={false}
      hasOlder={false}
      olderFailed={false}
      loadingOlder={false}
      {...handlers}
      {...extra}
    />
  );
}

function openMoreActions(id: string) {
  const article = screen
    .getByText(`Message ${id}`)
    .closest<HTMLElement>("[data-message-id]");
  const button = article?.parentElement?.querySelector<HTMLElement>(
    "button[aria-label='More actions']",
  );
  if (button === null || button === undefined) {
    throw new Error("Missing More actions");
  }
  button.focus();
  fireEvent.click(button);
}

describe("message rendering", () => {
  const messages = threadMessages(data);

  beforeEach(() => {
    rendered.length = 0;
    handlers.onInfo.mockReset();
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    return () => {
      vi.unstubAllGlobals();
    };
  });

  it("renders only the new message and moves the tab stop to it", () => {
    const view = render(list(messages), { wrapper: ComponentTestingProvider });
    rendered.length = 0;

    view.rerender(list(threadMessages(insertMessage(data, message("4")))));

    expect(new Set(rendered)).toEqual(new Set(["Message 4"]));
    expect(
      screen
        .getAllByRole("button", { name: "Reply", hidden: true })
        .map((button) => button.tabIndex),
    ).toEqual([-1, -1, -1, 0]);
  });

  it("renders only an edited message", () => {
    const view = render(list(messages), { wrapper: ComponentTestingProvider });
    rendered.length = 0;

    view.rerender(
      list(
        messages.map((entry) =>
          entry.id === "2" ? { ...entry, text: "Edited" } : entry,
        ),
      ),
    );

    expect(new Set(rendered)).toEqual(new Set(["Edited"]));
  });

  it("renders no other message after a deletion", () => {
    const view = render(list(messages), { wrapper: ComponentTestingProvider });
    rendered.length = 0;

    view.rerender(list(messages.filter(({ id }) => id !== "3")));

    expect(rendered).toEqual([]);
  });

  it("renders only the old and new current matches when the search moves", () => {
    const pattern = /message/giu;
    const view = render(
      list(messages, { search: { pattern, currentId: "1" } }),
      { wrapper: ComponentTestingProvider },
    );
    rendered.length = 0;

    view.rerender(list(messages, { search: { pattern, currentId: "2" } }));

    expect(new Set(rendered)).toEqual(new Set(["Message 1", "Message 2"]));
  });

  it("keeps the shared menu on its message when the list changes", async () => {
    const view = render(list(messages), { wrapper: ComponentTestingProvider });
    openMoreActions("2");
    await screen.findByRole("menuitem", { name: "Info" });

    view.rerender(
      list([...messages.filter(({ id }) => id !== "1"), message("4")]),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Info" }));

    expect(handlers.onInfo.mock.calls.map(([entry]) => entry.id)).toEqual([
      "2",
    ]);
  });

  it("closes the shared menu and focuses the list when its message is deleted", async () => {
    const view = render(list(messages), { wrapper: ComponentTestingProvider });
    openMoreActions("3");
    fireEvent.keyDown(await screen.findByRole("menu"), { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
    openMoreActions("2");
    await screen.findByRole("menuitem", { name: "Info" });

    view.rerender(list(messages.filter(({ id }) => id !== "2")));

    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Messages" })).toHaveFocus();
    });
  });

  it("renders message times again when the time zone changes", () => {
    const zone = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions");
    const options = new Intl.DateTimeFormat().resolvedOptions();
    zone.mockReturnValue({ ...options, timeZone: "UTC" });
    const view = render(list(messages), { wrapper: ComponentTestingProvider });
    expect(screen.getAllByText(/10:00/u)).toHaveLength(3);

    zone.mockReturnValue({ ...options, timeZone: "America/New_York" });
    view.rerender(list(messages));

    expect(screen.getAllByText(/6:00/u)).toHaveLength(3);
    zone.mockRestore();
  });
});

describe("chat pane rendering", () => {
  it("renders only what changed after a stream insertion and a refetch", async () => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal("fetch", () => new Promise(() => undefined));
    vi.stubGlobal(
      "visualViewport",
      Object.assign(new EventTarget(), { scale: 1, height: 800, offsetTop: 0 }),
    );
    const queryClient = new QueryClient();
    const { queryKey } = messagesOptions("main");
    queryClient.setQueryData<ThreadData>(queryKey, data);
    queryClient.setQueryData(threadsOptions.queryKey, []);
    const router = createRouter({
      routeTree: createRootRoute({
        component: () => <ChatPane view={{ kind: "main" }} />,
      }),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
      { wrapper: ComponentTestingProvider },
    );
    await screen.findByText("Message 3");
    rendered.length = 0;

    act(() => {
      queryClient.setQueryData<ThreadData>(queryKey, (current) =>
        insertMessage(current, message("4")),
      );
    });
    await screen.findByText("Message 4");
    expect(new Set(rendered)).toEqual(new Set(["Message 4"]));
    rendered.length = 0;

    act(() => {
      queryClient.setQueryData<ThreadData>(queryKey, {
        pages: [
          { messages: ["5", "4", "3", "2", "1"].map(message), hasMore: false },
        ],
        pageParams: [undefined],
      });
    });
    await screen.findByText("Message 5");
    expect(new Set(rendered)).toEqual(new Set(["Message 5"]));
    vi.unstubAllGlobals();
  });
});
