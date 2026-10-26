import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import {
  FILE_MAX_BYTES,
  FILES_PER_MESSAGE_MAX,
} from "@/definitions/attachment.defn";

import { clearChatSession } from "./chatSession";
import { Composer } from "./Composer";
import { FileDropZone } from "./FileDropZone";
import { useAttachments } from "./useAttachments";

function file(name: string, options: { type?: string; size?: number } = {}) {
  const created = new File(["x"], name, { type: options.type ?? "" });
  if (options.size !== undefined) {
    Object.defineProperty(created, "size", { value: options.size });
  }
  return created;
}

function Harness({
  onSend,
}: {
  onSend: (text: string, files: File[]) => void;
}) {
  const attachments = useAttachments("test");
  return (
    <FileDropZone onFiles={attachments.add}>
      <Composer
        ref={createRef()}
        chatKey="test"
        onSend={onSend}
        canSend
        attachments={attachments}
      />
    </FileDropZone>
  );
}

function renderComposer() {
  const onSend = vi.fn<(text: string, files: File[]) => void>();
  const { container } = render(<Harness onSend={onSend} />, {
    wrapper: ComponentTestingProvider,
  });
  const input = container.querySelector<HTMLInputElement>("input[type=file]");
  if (input === null) throw new Error("no file input");
  const textarea = screen.getByRole("textbox", { name: "Message" });
  return { onSend, input, textarea, zone: container.firstElementChild };
}

function choose(input: HTMLInputElement, files: File[]) {
  fireEvent.change(input, { target: { files } });
}

function attachedNames() {
  const list = screen.queryByRole("list", { name: "Attached files" });
  return list === null
    ? []
    : Array.from(list.querySelectorAll("li"), (item) =>
        item.querySelector("[title]")?.getAttribute("title"),
      );
}

const createObjectURL = vi.fn(() => "blob:preview");

describe("Composer attachments", () => {
  beforeEach(() => {
    createObjectURL.mockClear();
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
  });

  afterEach(() => {
    clearChatSession();
    Reflect.deleteProperty(URL, "createObjectURL");
    Reflect.deleteProperty(URL, "revokeObjectURL");
  });

  it("sends chosen files without text", () => {
    const { onSend, input } = renderComposer();
    const notes = file("notes.txt");

    choose(input, [notes]);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(onSend).toHaveBeenCalledWith("", [notes]);
    expect(attachedNames()).toEqual([]);
  });

  it("enables the send button only with text or files", () => {
    const { input, textarea } = renderComposer();
    const send = screen.getByRole("button", { name: "Send" });

    expect(send).toBeDisabled();
    fireEvent.change(textarea, { target: { value: "  " } });
    expect(send).toBeDisabled();
    fireEvent.change(textarea, { target: { value: "Hi" } });
    expect(send).toBeEnabled();
    fireEvent.change(textarea, { target: { value: "" } });
    choose(input, [file("notes.txt")]);
    expect(send).toBeEnabled();
  });

  it("opens the file picker from the attach button", () => {
    const { input } = renderComposer();
    const click = vi.spyOn(input, "click");

    fireEvent.click(screen.getByRole("button", { name: "Attach files" }));

    expect(click).toHaveBeenCalled();
  });

  it("adds pasted files", () => {
    const { textarea } = renderComposer();

    fireEvent.paste(textarea, {
      clipboardData: { files: [file("photo.png", { type: "image/png" })] },
    });

    expect(attachedNames()).toEqual(["photo.png"]);
    expect(createObjectURL).toHaveBeenCalled();
  });

  it("adds dropped files", () => {
    const { zone } = renderComposer();
    if (zone === null) throw new Error("no drop zone");
    const dataTransfer = { types: ["Files"], files: [file("a.pdf")] };

    fireEvent.dragEnter(zone, { dataTransfer });
    expect(screen.getByText("Drop files to attach")).toBeInTheDocument();
    fireEvent.drop(zone, { dataTransfer });

    expect(attachedNames()).toEqual(["a.pdf"]);
    expect(screen.queryByText("Drop files to attach")).toBeNull();
  });

  it("rejects a file above the size limit and says why", () => {
    const { input } = renderComposer();

    choose(input, [file("movie.mov", { size: FILE_MAX_BYTES + 1 })]);

    expect(attachedNames()).toEqual([]);
    expect(
      screen.getAllByText(
        "movie.mov is larger than 100 MB. Choose a smaller file.",
      ),
    ).toHaveLength(2);
  });

  it("accepts files up to the count limit and says why it stopped", () => {
    const { input } = renderComposer();
    const files = Array.from(
      { length: FILES_PER_MESSAGE_MAX + 1 },
      (_, index) => file(`${String(index)}.txt`),
    );

    choose(input, files);

    expect(attachedNames()).toHaveLength(FILES_PER_MESSAGE_MAX);
    expect(
      screen.getByText("You can attach up to 10 files to one message."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /^Attached .*\. You can attach up to 10 files to one message\.$/,
      ),
    ).toBeInTheDocument();
  });

  it("removes an attached file", () => {
    const { input } = renderComposer();

    choose(input, [file("a.txt"), file("b.txt")]);
    fireEvent.click(screen.getByRole("button", { name: "Remove a.txt" }));

    expect(attachedNames()).toEqual(["b.txt"]);
  });

  it("announces attached and removed files", () => {
    const { input } = renderComposer();

    choose(input, [file("a.txt"), file("b.txt")]);
    expect(screen.getByText("Attached a.txt, b.txt.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove a.txt" }));
    expect(screen.getByText("Removed a.txt.")).toBeInTheDocument();
  });

  it("keeps the text length error apart from a file error", () => {
    const { input, textarea } = renderComposer();

    choose(input, [file("movie.mov", { size: FILE_MAX_BYTES + 1 })]);
    fireEvent.change(textarea, { target: { value: "x".repeat(20_001) } });

    expect(
      screen.getByText(
        "The message is 1 characters too long. Shorten it to send it.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(
        "movie.mov is larger than 100 MB. Choose a smaller file.",
      ),
    ).toHaveLength(2);
  });
});

describe("Composer draft", () => {
  afterEach(() => {
    clearChatSession();
  });

  it("keeps the draft when the composer mounts again", () => {
    const first = renderComposer();
    fireEvent.change(first.textarea, { target: { value: "Half a thought" } });
    cleanup();

    const second = renderComposer();

    expect(second.textarea).toHaveValue("Half a thought");
    expect(window.localStorage.getItem("chat-draft:test")).toBe(
      "Half a thought",
    );
  });

  it("clears the stored draft when the message is sent", () => {
    const { textarea } = renderComposer();
    fireEvent.change(textarea, { target: { value: "Hello" } });

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(textarea).toHaveValue("");
    expect(window.localStorage.getItem("chat-draft:test")).toBeNull();
  });

  it("keeps attachments and their previews when the composer mounts again", () => {
    const createObjectURL = vi.fn(() => "blob:kept");
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const first = renderComposer();
    choose(first.input, [file("photo.png", { type: "image/png" })]);
    cleanup();

    renderComposer();

    expect(attachedNames()).toEqual(["photo.png"]);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:kept");
    Reflect.deleteProperty(URL, "createObjectURL");
    Reflect.deleteProperty(URL, "revokeObjectURL");
  });
});
