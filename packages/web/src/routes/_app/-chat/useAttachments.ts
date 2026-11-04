import { useLingui as useLinguiMacro } from "@lingui/react/macro";
import { useState } from "react";
import { v4 } from "uuid";

import {
  FILE_MAX_BYTES,
  FILES_PER_MESSAGE_MAX,
  isInlineImage,
} from "@/definitions/attachment.defn";

import {
  type Attachment,
  attachments,
  revokePreview,
  useAttachmentItems,
} from "./chatSession";

export type Attachments = ReturnType<typeof useAttachments>;

export interface AttachmentProblem {
  text: string;
  appSettings: boolean;
}

export function useAttachments(chatKey: string) {
  const { t } = useLinguiMacro();
  const items = useAttachmentItems(chatKey);
  const [problem, setProblem] = useState<AttachmentProblem | undefined>(
    undefined,
  );
  const [announcement, setAnnouncement] = useState({ key: 0, text: "" });

  function announce(text: string) {
    setAnnouncement((current) => ({ key: current.key + 1, text }));
  }

  function add(files: readonly File[]) {
    const maxSize = `${String(FILE_MAX_BYTES / 1024 / 1024)} MB`;
    const maxCount = FILES_PER_MESSAGE_MAX;
    const tooLarge = files.filter((file) => file.size > FILE_MAX_BYTES);
    const fitting = files.filter((file) => file.size <= FILE_MAX_BYTES);
    const room = Math.max(
      0,
      FILES_PER_MESSAGE_MAX - attachments.get(chatKey).length,
    );
    const accepted = fitting.slice(0, room);
    const firstTooLarge = tooLarge[0]?.name ?? "";

    const rejection =
      tooLarge.length === 1
        ? t`${firstTooLarge} is larger than ${maxSize}. Choose a smaller file.`
        : tooLarge.length > 1
          ? t`Some files are larger than ${maxSize}. Choose smaller files.`
          : fitting.length > room
            ? t`You can attach up to ${maxCount} files to one message.`
            : undefined;
    setProblem(
      rejection === undefined
        ? undefined
        : { text: rejection, appSettings: false },
    );
    if (rejection !== undefined) announce(rejection);
    if (accepted.length === 0) return;

    const added = accepted.map((file) => {
      const previewUrl = isInlineImage(file.type)
        ? URL.createObjectURL(file)
        : undefined;
      return { key: v4(), file, previewUrl } satisfies Attachment;
    });
    attachments.update(chatKey, (current) => [...current, ...added]);
    const names = accepted.map((file) => file.name).join(", ");
    const attached = t`Attached ${names}.`;
    announce(rejection === undefined ? attached : `${attached} ${rejection}`);
  }

  function report(text: string, options: { appSettings?: boolean } = {}) {
    setProblem({ text, appSettings: options.appSettings ?? false });
    announce(text);
  }

  function remove(key: string) {
    setProblem(undefined);
    const item = attachments.get(chatKey).find((entry) => entry.key === key);
    if (item === undefined) return;
    revokePreview(item);
    const name = item.file.name;
    announce(t`Removed ${name}.`);
    attachments.update(chatKey, (current) =>
      current.filter((entry) => entry.key !== key),
    );
  }

  function clear() {
    setProblem(undefined);
    for (const item of attachments.get(chatKey)) revokePreview(item);
    attachments.set(chatKey, attachments.empty);
  }

  return {
    items,
    files: items.map((item) => item.file),
    problem,
    announcement,
    add,
    report,
    remove,
    clear,
  };
}
