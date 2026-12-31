import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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
import type { MessageDto, MessageQuoteDto } from "@/definitions/message.defn";
import { CameraDeniedError } from "@/lib/camera";

import { cancelReply, clearChatSession, startReply } from "./chatSession";
import { Composer } from "./Composer";
import { FileDropZone } from "./FileDropZone";
import { useAttachments } from "./useAttachments";

const mocks = vi.hoisted(() => ({
  nativeApp: false,
  nativeCamera: true,
  coarsePointer: false,
  takeNativePhoto: vi.fn<() => Promise<File | undefined>>(),
  openNativeAppSettings: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/lib/nativeApp", () => ({
  isNativeApp: () => mocks.nativeApp,
  useIsNativeApp: () => mocks.nativeApp,
}));

vi.mock("@/lib/camera", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/camera")>()),
  isNativeCameraAvailable: () => mocks.nativeCamera,
  takeNativePhoto: mocks.takeNativePhoto,
  openNativeAppSettings: mocks.openNativeAppSettings,
}));

beforeEach(() => {
  mocks.nativeApp = false;
  mocks.nativeCamera = true;
  mocks.coarsePointer = false;
  mocks.takeNativePhoto.mockReset();
  mocks.openNativeAppSettings.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches:
        query === "(pointer: coarse)"
          ? mocks.coarsePointer
          : query === "(pointer: fine)"
            ? !mocks.coarsePointer
            : false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function file(name: string, options: { type?: string; size?: number } = {}) {
  const created = new File(["x"], name, { type: options.type ?? "" });
  if (options.size !== undefined) {
    Object.defineProperty(created, "size", { value: options.size });
  }
  return created;
}

type OnSend = (
  text: string,
  files: File[],
  replyTo: MessageQuoteDto | null,
) => void;

function Harness({
  onSend,
  canSend = true,
}: {
  onSend: OnSend;
  canSend?: boolean;
}) {
  const attachments = useAttachments("test");
  return (
    <FileDropZone onFiles={attachments.add}>
      <Composer
        ref={createRef()}
        chatKey="test"
        onSend={onSend}
        canSend={canSend}
        attachments={attachments}
      />
    </FileDropZone>
  );
}

function renderComposer() {
  const onSend = vi.fn<OnSend>();
  const { container } = render(<Harness onSend={onSend} />, {
    wrapper: ComponentTestingProvider,
  });
  const input = container.querySelector<HTMLInputElement>(
    "input[type=file]:not([capture])",
  );
  if (input === null) throw new Error("no file input");
  const textarea = screen.getByRole("textbox", { name: "Message" });
  return {
    onSend,
    input,
    textarea,
    zone: container.firstElementChild,
    cameraInput: container.querySelector<HTMLInputElement>(
      "input[type=file][capture]",
    ),
  };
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

    expect(onSend).toHaveBeenCalledWith("", [notes], null);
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

  it("opens the file picker from the attach button on a desktop browser", () => {
    const { input, cameraInput } = renderComposer();
    const click = vi.spyOn(input, "click");

    fireEvent.click(screen.getByRole("button", { name: "Attach files" }));

    expect(click).toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(cameraInput).toBeNull();
  });

  it("adds pasted files", () => {
    const { textarea } = renderComposer();

    const notPrevented = fireEvent.paste(textarea, {
      clipboardData: {
        files: [file("photo.png", { type: "image/png" })],
        getData: () => "",
      },
    });

    expect(notPrevented).toBe(false);
    expect(attachedNames()).toEqual(["photo.png"]);
    expect(createObjectURL).toHaveBeenCalled();
  });

  it("keeps a text paste as text", () => {
    const { textarea } = renderComposer();

    const notPrevented = fireEvent.paste(textarea, {
      clipboardData: { files: [], getData: () => "Hello" },
    });

    expect(notPrevented).toBe(true);
    expect(attachedNames()).toEqual([]);
  });

  it("keeps text with a picture of it as text only", () => {
    const { textarea } = renderComposer();

    const notPrevented = fireEvent.paste(textarea, {
      clipboardData: {
        files: [file("image.png", { type: "image/png" })],
        getData: () => "Cell text",
      },
    });

    expect(notPrevented).toBe(true);
    expect(attachedNames()).toEqual([]);
  });

  it("attaches a copied file without its name as text", () => {
    const { textarea } = renderComposer();

    const notPrevented = fireEvent.paste(textarea, {
      clipboardData: {
        files: [file("report.pdf", { type: "application/pdf" })],
        getData: () => "report.pdf",
      },
    });

    expect(notPrevented).toBe(false);
    expect(attachedNames()).toEqual(["report.pdf"]);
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

  it("shows the total for multiple files and hides it when one is left", () => {
    const { input } = renderComposer();
    choose(input, [file("a.txt"), file("b.txt")]);
    expect(screen.getByText("2 of 10 files, 2 bytes")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Remove a.txt" }));
    expect(screen.queryByText(/of 10 files/)).toBeNull();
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

    expect(screen.getByText("1 character too long")).toBeInTheDocument();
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

  it("keeps the length error separate from the file count and returns focus after a blocked send", () => {
    const { input, textarea, onSend } = renderComposer();
    choose(input, [file("a.txt"), file("b.txt")]);
    fireEvent.change(textarea, { target: { value: "x".repeat(20_001) } });
    const send = screen.getByRole("button", { name: "Send" });
    expect(textarea).toHaveAccessibleDescription("1 character too long");
    expect(send).toHaveAccessibleDescription("1 character too long");
    expect(screen.getByText("2 of 10 files, 2 bytes")).toBeVisible();
    fireEvent.click(send);
    expect(textarea).toHaveFocus();
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.change(textarea, { target: { value: "x".repeat(20_000) } });
    fireEvent.click(send);
    expect(onSend).toHaveBeenCalledOnce();
  });

  it("keeps accepting input without a duplicate loading or error notice", () => {
    const onSend = vi.fn<OnSend>();
    const { container } = render(<Harness onSend={onSend} canSend={false} />, {
      wrapper: ComponentTestingProvider,
    });
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "Still writing" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(field).toHaveValue("Still writing");
    expect(container.textContent).not.toMatch(/load|failed/i);
    expect(onSend).not.toHaveBeenCalled();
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

async function openAttachMenu() {
  fireEvent.click(screen.getByRole("button", { name: "Attach files" }));
  return screen.findByRole("menu");
}

describe("Composer attach menu", () => {
  beforeEach(() => {
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
  });

  afterEach(() => {
    clearChatSession();
    Reflect.deleteProperty(URL, "createObjectURL");
    Reflect.deleteProperty(URL, "revokeObjectURL");
  });

  it("offers a file upload and a camera input on a touch browser", async () => {
    mocks.coarsePointer = true;
    const { input, cameraInput } = renderComposer();
    if (cameraInput === null) throw new Error("no camera input");
    expect(cameraInput).toHaveAttribute("accept", "image/*");
    expect(cameraInput).toHaveAttribute("capture", "environment");
    const chooseFile = vi.spyOn(input, "click");
    const capture = vi.spyOn(cameraInput, "click");

    await openAttachMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Take photo" }));
    expect(capture).toHaveBeenCalled();
    expect(mocks.takeNativePhoto).not.toHaveBeenCalled();

    await openAttachMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Upload file" }));
    expect(chooseFile).toHaveBeenCalled();
  });

  it("uses the camera input in an app without the camera plugin", async () => {
    mocks.nativeApp = true;
    mocks.nativeCamera = false;
    const { cameraInput } = renderComposer();
    if (cameraInput === null) throw new Error("no camera input");
    const capture = vi.spyOn(cameraInput, "click");

    await openAttachMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Take photo" }));

    expect(capture).toHaveBeenCalled();
    expect(mocks.takeNativePhoto).not.toHaveBeenCalled();
  });

  it("attaches a photo from the camera in the native app", async () => {
    mocks.nativeApp = true;
    const photo = file("photo-2026-01-02-030405.jpg", { type: "image/jpeg" });
    mocks.takeNativePhoto.mockResolvedValue(photo);
    const { cameraInput } = renderComposer();
    expect(cameraInput).toBeNull();

    await openAttachMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Take photo" }));

    await waitFor(() => {
      expect(attachedNames()).toEqual(["photo-2026-01-02-030405.jpg"]);
    });
  });

  it("does nothing when the user cancels the camera", async () => {
    mocks.nativeApp = true;
    mocks.takeNativePhoto.mockResolvedValue(undefined);
    renderComposer();

    await openAttachMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Take photo" }));

    await waitFor(() => {
      expect(mocks.takeNativePhoto).toHaveBeenCalled();
    });
    expect(attachedNames()).toEqual([]);
    expect(
      screen.queryByRole("button", { name: "Open app settings" }),
    ).toBeNull();
  });

  it("links to the app settings when the camera is denied", async () => {
    mocks.nativeApp = true;
    mocks.takeNativePhoto.mockRejectedValue(new CameraDeniedError());
    renderComposer();

    await openAttachMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Take photo" }));

    const settings = await screen.findByRole("button", {
      name: "Open app settings",
    });
    expect(
      screen.getAllByText(
        /The app has no access to the camera\. Allow camera access in the app settings\./,
      ).length,
    ).toBeGreaterThan(0);
    fireEvent.click(settings);
    expect(mocks.openNativeAppSettings).toHaveBeenCalled();
  });

  it("says when the app settings do not open", async () => {
    mocks.nativeApp = true;
    mocks.takeNativePhoto.mockRejectedValue(new CameraDeniedError());
    mocks.openNativeAppSettings.mockRejectedValue(new Error("no activity"));
    renderComposer();

    await openAttachMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Take photo" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Open app settings" }),
    );

    expect(
      await screen.findAllByText(
        "The app settings did not open. Open them from the Android settings.",
      ),
    ).toHaveLength(2);
  });

  it("says when the camera fails", async () => {
    mocks.nativeApp = true;
    mocks.takeNativePhoto.mockRejectedValue(new Error("boom"));
    renderComposer();

    await openAttachMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Take photo" }));

    expect(
      await screen.findAllByText("The photo could not be taken. Try again."),
    ).toHaveLength(2);
    expect(
      screen.queryByRole("button", { name: "Open app settings" }),
    ).toBeNull();
  });
});

describe("Composer reply", () => {
  const original: MessageDto = {
    id: "0198f2a0-0000-7000-8000-0000000000aa",
    author: "assistant",
    level: "normal",
    text: "Dinner\nat 7?",
    threadId: null,
    clientKey: null,
    files: [],
    linkCard: null,
    replyTo: null,
    createdAt: new Date(0),
    readAt: null,
    editedAt: null,
  };

  afterEach(() => {
    cleanup();
    clearChatSession();
  });

  it("shows the reply bar of its chat only and sends the quote once", () => {
    startReply("other", original);
    const { onSend, textarea } = renderComposer();
    expect(screen.queryByText("Dinner at 7?")).toBeNull();

    act(() => {
      startReply("test", original);
    });

    expect(screen.getByText("Dinner at 7?")).toBeTruthy();
    expect(screen.getByText("In reply to the assistant:")).toBeTruthy();
    expect(textarea).toHaveAccessibleDescription(
      /^In reply to the assistant: Dinner at 7\?\s*$/u,
    );
    fireEvent.change(textarea, { target: { value: "Yes" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(onSend).toHaveBeenCalledWith("Yes", [], {
      id: original.id,
      author: "assistant",
      excerpt: "Dinner at 7?",
      threadId: null,
      file: null,
    });
    expect(screen.queryByText("Dinner at 7?")).toBeNull();
    cancelReply("other");
  });

  it("cancels the reply with the button and with Escape", () => {
    startReply("test", original);
    const { onSend, textarea } = renderComposer();

    fireEvent.click(screen.getByRole("button", { name: "Cancel reply" }));

    expect(screen.queryByText("Dinner at 7?")).toBeNull();
    expect(document.activeElement).toBe(textarea);

    act(() => {
      startReply("test", original);
    });
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByText("Dinner at 7?")).toBeNull();

    fireEvent.change(textarea, { target: { value: "Plain" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledWith("Plain", [], null);
  });
});
