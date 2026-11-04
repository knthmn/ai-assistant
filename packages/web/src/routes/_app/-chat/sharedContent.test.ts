import { setupI18n } from "@lingui/core";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { FILES_PER_MESSAGE_MAX } from "@/definitions/attachment.defn";

import {
  attachmentProblems,
  attachments,
  clearChatSession,
  MAIN_CHAT,
  setDraft,
} from "./chatSession";
import { addSharedContent } from "./sharedContent";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function file(name: string) {
  return new File(["x"], name, { type: "text/plain" });
}

function draftText(): string {
  return window.localStorage.getItem(`chat-draft:${MAIN_CHAT}`) ?? "";
}

describe("addSharedContent", () => {
  afterEach(() => {
    clearChatSession();
  });

  it("adds the text and the files to the main draft", () => {
    setDraft(MAIN_CHAT, "Hello  ");

    addSharedContent(i18n, {
      text: " https://example.com/page \n",
      files: [file("notes.txt")],
      tooLarge: [],
      overCount: 0,
      unreadable: 0,
    });

    expect(draftText()).toBe("Hello\nhttps://example.com/page");
    expect(attachments.get(MAIN_CHAT).map((item) => item.file.name)).toEqual([
      "notes.txt",
    ]);
    expect(attachmentProblems.get(MAIN_CHAT)).toBeUndefined();
  });

  it("reports the files that were dropped", () => {
    addSharedContent(i18n, {
      text: "",
      files: [file("a.txt")],
      tooLarge: ["huge.mp4"],
      overCount: 2,
      unreadable: 1,
    });

    expect(draftText()).toBe("");
    expect(attachments.get(MAIN_CHAT)).toHaveLength(1);
    expect(attachmentProblems.get(MAIN_CHAT)?.text).toBe(
      `huge.mp4 is larger than 100 MB. Choose a smaller file. You can attach up to ${String(FILES_PER_MESSAGE_MAX)} files to one message. Some shared files could not be read.`,
    );
  });

  it("keeps the count limit of a message", () => {
    addSharedContent(i18n, {
      text: "",
      files: Array.from({ length: FILES_PER_MESSAGE_MAX + 2 }, (_, index) =>
        file(`${String(index)}.txt`),
      ),
      tooLarge: [],
      overCount: 0,
      unreadable: 0,
    });

    expect(attachments.get(MAIN_CHAT)).toHaveLength(FILES_PER_MESSAGE_MAX);
    expect(attachmentProblems.get(MAIN_CHAT)?.text).toBe(
      `You can attach up to ${String(FILES_PER_MESSAGE_MAX)} files to one message.`,
    );
  });
});
