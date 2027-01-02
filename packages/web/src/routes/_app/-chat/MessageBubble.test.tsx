import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { AttachmentDto } from "@/definitions/attachment.defn";
import type { LinkCardDto } from "@/definitions/linkPreview.defn";
import type { MessageDto } from "@/definitions/message.defn";

import { MediaViewerContext } from "./mediaViewerControls";
import { MessageActionsProvider } from "./MessageActions";
import { MessageBubble } from "./MessageBubble";

function attachment(
  id: string,
  name: string,
  mediaType: string,
): AttachmentDto {
  return { id, name, size: 2048, mediaType, width: null, height: null };
}

const video = attachment(
  "0198f2a0-0000-7000-8000-000000000001",
  "clip.mp4",
  "video/mp4",
);
const audio = attachment(
  "0198f2a0-0000-7000-8000-000000000002",
  "song.mp3",
  "audio/mpeg",
);
const archive = attachment(
  "0198f2a0-0000-7000-8000-000000000003",
  "data.zip",
  "application/zip",
);
const quicktime = attachment(
  "0198f2a0-0000-7000-8000-000000000004",
  "clip.mov",
  "video/quicktime",
);

function message(files: AttachmentDto[]): MessageDto {
  return {
    id: "0198f2a0-0000-7000-8000-0000000000aa",
    author: "user",
    level: "normal",
    text: "",
    threadId: null,
    clientKey: null,
    files,
    linkCard: null,
    replyTo: null,
    createdAt: new Date(0),
    readAt: null,
    editedAt: null,
  };
}

function ActionsWrapper({ children }: { children: ReactNode }) {
  return (
    <ComponentTestingProvider>
      <MessageActionsProvider>{children}</MessageActionsProvider>
    </ComponentTestingProvider>
  );
}

function renderBubble(files: AttachmentDto[]) {
  const open = vi.fn();
  const result = render(
    <MediaViewerContext value={open}>
      <MessageBubble message={message(files)} />
    </MediaViewerContext>,
    { wrapper: ComponentTestingProvider },
  );
  return { open, ...result };
}

describe("MessageBubble attachments", () => {
  it("plays video and audio in the bubble", () => {
    const { container } = renderBubble([video, audio]);

    const player = container.querySelector("video");
    expect(player).toHaveAttribute("src", `/api/files/${video.id}`);
    expect(player).toHaveAttribute("preload", "metadata");
    expect(player).toHaveAttribute("controls");
    const sound = container.querySelector("audio");
    expect(sound).toHaveAttribute("src", `/api/files/${audio.id}`);
    expect(sound).toHaveAttribute("controls");
  });

  it("keeps the sent order and groups neighbours of the same kind", () => {
    const image = (id: string, name: string) =>
      attachment(`0198f2a0-0000-7000-8000-0000000001${id}`, name, "image/png");
    const { container } = renderBubble([
      archive,
      image("01", "a.png"),
      image("02", "b.png"),
      audio,
      quicktime,
    ]);

    expect(
      [...container.querySelectorAll("a")].map(
        (link) =>
          link.querySelector("img")?.getAttribute("alt") ??
          link.querySelector("[title]")?.getAttribute("title"),
      ),
    ).toEqual(["data.zip", "a.png", "b.png", "song.mp3", "clip.mov"]);
    expect(
      [...container.querySelectorAll("ul")].map((list) => list.children.length),
    ).toEqual([1, 2, 1]);
  });

  it("shows the text before the files", () => {
    render(
      <MessageBubble message={{ ...message([archive]), text: "The papers" }} />,
      { wrapper: ComponentTestingProvider },
    );

    expect(
      screen
        .getByText("The papers")
        .compareDocumentPosition(
          screen.getByRole("link", { name: /data\.zip/ }),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows no player for media types outside the allow-list", () => {
    const { container } = renderBubble([quicktime]);

    expect(container.querySelector("video")).toBeNull();
    expect(screen.getByRole("link", { name: /clip\.mov/ })).toBeInTheDocument();
  });

  it("opens the viewer from a file chip", () => {
    const { open } = renderBubble([archive, video]);

    fireEvent.click(screen.getByRole("link", { name: /data\.zip/ }));
    fireEvent.click(screen.getByRole("link", { name: /clip\.mp4/ }));

    expect(open.mock.calls).toEqual([[archive.id], [video.id]]);
  });

  it("keeps the download for a modified click", () => {
    const { open } = renderBubble([archive]);
    const link = screen.getByRole("link", { name: /data\.zip/ });

    fireEvent.click(link, { ctrlKey: true });

    expect(open).not.toHaveBeenCalled();
    expect(link).toHaveAttribute("download", "data.zip");
  });
});

describe("MessageBubble link preview", () => {
  const card: LinkCardDto = {
    url: "https://example.com/post#intro",
    domain: "example.com",
    preview: {
      id: "0198f2a0-0000-7000-8000-0000000000bb",
      title: "A post",
      description: "About things",
      siteName: "Example Blog",
      image: { width: 1200, height: 630 },
    },
  };

  it.each(["user", "assistant"] as const)(
    "shows a card with the server image for a %s message",
    (author) => {
      render(
        <MessageBubble
          message={{
            ...message([]),
            author,
            text: `Read ${card.url}`,
            linkCard: card,
          }}
        />,
        { wrapper: ComponentTestingProvider },
      );

      const link = screen.getByRole("link", { name: /A post.*About things/u });
      expect(link).toHaveAttribute("href", card.url);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveTextContent("Example Blog, example.com");
      const image = link.querySelector("img");
      expect(image).toHaveAttribute(
        "src",
        `/api/link-previews/${card.preview.id}/image`,
      );
    },
  );

  it("shows no card while the preview is pending", () => {
    const { container } = render(
      <MessageBubble
        message={{ ...message([]), text: `Read ${card.url}`, linkCard: null }}
      />,
      { wrapper: ComponentTestingProvider },
    );
    expect(container.querySelector("[data-link-preview]")).toBeNull();
  });

  it("drops the image when it fails to load", () => {
    render(
      <MessageBubble
        message={{ ...message([]), text: card.url, linkCard: card }}
      />,
      { wrapper: ComponentTestingProvider },
    );
    const link = screen.getByRole("link", { name: /A post/u });
    const image = link.querySelector("img");
    if (image === null) throw new Error("Missing image");
    fireEvent.error(image);
    expect(link.querySelector("img")).toBeNull();
    expect(link).toHaveTextContent("A post");
  });
});

describe("MessageBubble reply", () => {
  const vibrate = vi.fn<(pattern: number) => boolean>(() => true);

  beforeEach(() => {
    vibrate.mockClear();
    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      value: vibrate,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "vibrate");
  });

  function renderReplyable(author: MessageDto["author"] = "user") {
    const onReply = vi.fn<(message: MessageDto) => void>();
    const shown = { ...message([]), author, text: "Hello" };
    const { container } = render(
      <MessageBubble message={shown} onReply={onReply} />,
      { wrapper: ActionsWrapper },
    );
    const article = container.querySelector("article");
    if (article === null) throw new Error("no article");
    return { onReply, article, shown };
  }

  function drag(
    target: HTMLElement,
    path: [number, number][],
    pointerType = "touch",
  ) {
    const [start, ...moves] = path;
    if (start === undefined) throw new Error("empty path");
    const init = { pointerId: 1, pointerType, isPrimary: true };
    fireEvent.pointerDown(target, {
      ...init,
      clientX: start[0],
      clientY: start[1],
    });
    for (const [x, y] of moves) {
      fireEvent.pointerMove(target, { ...init, clientX: x, clientY: y });
    }
    const end = moves.at(-1) ?? start;
    fireEvent.pointerUp(target, { ...init, clientX: end[0], clientY: end[1] });
  }

  it("offers Reply in the message toolbar", () => {
    const { onReply, shown } = renderReplyable("assistant");

    fireEvent.click(screen.getByRole("button", { name: "Reply" }));

    expect(onReply).toHaveBeenCalledWith(shown);
  });

  it.each(["user", "assistant"] as const)(
    "starts a reply when a %s message is swiped right past the threshold",
    (author) => {
      const { onReply, article, shown } = renderReplyable(author);

      drag(article, [
        [100, 200],
        [130, 202],
        [180, 204],
        [200, 204],
      ]);

      expect(onReply).toHaveBeenCalledExactlyOnceWith(shown);
      expect(vibrate).toHaveBeenCalledTimes(1);
      expect(article.style.translate).toBe("");
    },
  );

  it("moves the message with the finger and springs back", () => {
    const { article } = renderReplyable();

    fireEvent.pointerDown(article, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      clientX: 100,
      clientY: 200,
    });
    fireEvent.pointerMove(article, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      clientX: 140,
      clientY: 200,
    });

    expect(article.style.translate).toBe("40px 0");
    expect(article).toHaveAttribute("data-swiping");

    fireEvent.pointerCancel(article, { pointerId: 1, pointerType: "touch" });

    expect(article.style.translate).toBe("");
    expect(article).not.toHaveAttribute("data-swiping");
  });

  it.each([
    [
      "a short swipe",
      [
        [100, 200],
        [150, 200],
      ],
      "touch",
    ],
    [
      "a swipe from the screen edge",
      [
        [10, 200],
        [120, 200],
      ],
      "touch",
    ],
    [
      "a mostly vertical drag",
      [
        [100, 200],
        [108, 230],
        [200, 240],
      ],
      "touch",
    ],
    [
      "a swipe to the left",
      [
        [200, 200],
        [100, 200],
      ],
      "touch",
    ],
    [
      "a mouse drag",
      [
        [100, 200],
        [200, 200],
      ],
      "mouse",
    ],
  ] as const)("ignores %s", (_name, path, pointerType) => {
    const { onReply, article } = renderReplyable();

    drag(
      article,
      path.map(([x, y]) => [x, y]),
      pointerType,
    );

    expect(onReply).not.toHaveBeenCalled();
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("blocks the click that ends a swipe", () => {
    const { article } = renderReplyable();
    const clicked = vi.fn();
    article.addEventListener("click", clicked);

    drag(article, [
      [100, 200],
      [200, 200],
    ]);
    fireEvent.click(article);
    fireEvent.click(article);

    expect(clicked).toHaveBeenCalledTimes(1);
  });
});

describe("MessageBubble actions", () => {
  function renderActionable() {
    const handlers = {
      onReply: vi.fn<(message: MessageDto) => void>(),
      onMove: vi.fn<(message: MessageDto) => void>(),
      onSelect: vi.fn<(message: MessageDto) => void>(),
      onInfo: vi.fn<(message: MessageDto) => void>(),
    };
    const shown = { ...message([]), text: "Hello" };
    const { container } = render(
      <MessageBubble message={shown} {...handlers} />,
      { wrapper: ActionsWrapper },
    );
    const article = container.querySelector("article");
    if (article === null) throw new Error("no article");
    return { ...handlers, article, shown };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows Reply, Copy and Move in the toolbar and Select and Info under More", async () => {
    const { onSelect, onInfo, shown } = renderActionable();
    const toolbar = screen.getByRole("toolbar", { name: "Message actions" });

    expect(
      within(toolbar)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Reply", "Copy", "Move to thread", "More actions"]);

    fireEvent.click(
      within(toolbar).getByRole("button", { name: "More actions" }),
    );
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Select", "Info"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Select" }));
    expect(onSelect).toHaveBeenCalledWith(shown);
    expect(onInfo).not.toHaveBeenCalled();
  });

  it("moves between the toolbar buttons with the arrow keys", () => {
    renderActionable();
    const toolbar = screen.getByRole("toolbar", { name: "Message actions" });
    within(toolbar).getByRole("button", { name: "Reply" }).focus();

    const visited = [
      "ArrowRight",
      "End",
      "ArrowRight",
      "ArrowLeft",
      "Home",
    ].map((key) => {
      fireEvent.keyDown(document.activeElement ?? toolbar, { key });
      return document.activeElement?.getAttribute("aria-label");
    });

    expect(visited).toEqual([
      "Copy",
      "More actions",
      "Reply",
      "More actions",
      "Reply",
    ]);
  });

  it("opens a menu with all actions on a touch long press", async () => {
    vi.useFakeTimers();
    const { onInfo, article, shown } = renderActionable();

    fireEvent.pointerDown(article, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      clientX: 100,
      clientY: 100,
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.pointerUp(article, { pointerId: 1, pointerType: "touch" });
    vi.useRealTimers();

    const menu = await screen.findByRole("menu", { name: "Message actions" });
    expect(article).toHaveClass("ring-2");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Reply", "Copy", "Move to thread", "Select", "Info"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Info" }));
    expect(onInfo).toHaveBeenCalledWith(shown);
  });

  it("opens no menu on a mouse long press", () => {
    vi.useFakeTimers();
    const { article } = renderActionable();

    fireEvent.pointerDown(article, {
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      clientX: 100,
      clientY: 100,
    });
    act(() => {
      vi.advanceTimersByTime(800);
    });

    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("copies the message text", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() =>
      Promise.resolve(),
    );
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    try {
      renderActionable();

      fireEvent.click(screen.getByRole("button", { name: "Copy" }));

      expect(writeText).toHaveBeenCalledWith("Hello");
      await Promise.resolve();
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });
});

describe("MessageBubble edited tag", () => {
  const editedAt = new Date("2026-01-05T15:09:00Z");

  function renderAssistant(edited: Date | null) {
    return render(
      <MessageBubble
        message={{
          ...message([]),
          author: "assistant",
          text: "Fixed",
          editedAt: edited,
        }}
      />,
      { wrapper: ActionsWrapper },
    );
  }

  it("shows the tag next to the time with the edit time", () => {
    const { container } = renderAssistant(editedAt);

    expect(screen.getByText("Edited")).toBeVisible();
    expect(
      [...container.querySelectorAll("time")].map((time) =>
        time.getAttribute("datetime"),
      ),
    ).toEqual([new Date(0).toISOString(), editedAt.toISOString()]);
  });

  it("shows no tag for a message that was not edited", () => {
    renderAssistant(null);

    expect(screen.queryByText("Edited")).toBeNull();
  });
});
