import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { AttachmentDto } from "@/definitions/attachment.defn";
import type { MessageDto } from "@/definitions/message.defn";

import { MediaViewerContext } from "./mediaViewerControls";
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
    createdAt: new Date(0),
    readAt: null,
  };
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
