import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { v4 } from "uuid";

import {
  FILE_MAX_BYTES,
  FILES_PER_MESSAGE_MAX,
  isInlineImage,
} from "@/definitions/attachment.defn";

import {
  type Attachment,
  attachmentAnnouncements,
  attachmentProblems,
  attachments,
  revokePreview,
  useAttachmentAnnouncement,
  useAttachmentItems,
  useAttachmentProblem,
} from "./chatSession";

export type Attachments = ReturnType<typeof useAttachments>;

export type DroppedFiles = {
  tooLarge?: readonly string[];
  overCount?: number;
  unreadable?: number;
};

function announce(chatKey: string, text: string) {
  attachmentAnnouncements.update(chatKey, (current) => ({
    key: current.key + 1,
    text,
  }));
}

function reportProblem(
  chatKey: string,
  text: string,
  options: { appSettings?: boolean } = {},
) {
  attachmentProblems.set(chatKey, {
    text,
    appSettings: options.appSettings ?? false,
  });
  announce(chatKey, text);
}

export function addAttachments(
  i18n: I18n,
  chatKey: string,
  files: readonly File[],
  dropped: DroppedFiles = {},
) {
  const maxSize = `${String(FILE_MAX_BYTES / 1024 / 1024)} MB`;
  const maxCount = FILES_PER_MESSAGE_MAX;
  const tooLarge = [
    ...(dropped.tooLarge ?? []),
    ...files
      .filter((file) => file.size > FILE_MAX_BYTES)
      .map((file) => file.name),
  ];
  const fitting = files.filter((file) => file.size <= FILE_MAX_BYTES);
  const room = Math.max(
    0,
    FILES_PER_MESSAGE_MAX - attachments.get(chatKey).length,
  );
  const accepted = fitting.slice(0, room);
  const firstTooLarge = tooLarge[0] ?? "";

  const rejections = [
    tooLarge.length === 1
      ? i18n._(
          msg`${firstTooLarge} is larger than ${maxSize}. Choose a smaller file.`,
        )
      : tooLarge.length > 1
        ? i18n._(
            msg`Some files are larger than ${maxSize}. Choose smaller files.`,
          )
        : undefined,
    fitting.length > room || (dropped.overCount ?? 0) > 0
      ? i18n._(msg`You can attach up to ${maxCount} files to one message.`)
      : undefined,
    (dropped.unreadable ?? 0) > 0
      ? i18n._(msg`Some shared files could not be read.`)
      : undefined,
  ].filter((text) => text !== undefined);
  const rejection = rejections.length === 0 ? undefined : rejections.join(" ");
  attachmentProblems.set(
    chatKey,
    rejection === undefined
      ? undefined
      : { text: rejection, appSettings: false },
  );
  if (accepted.length === 0) {
    if (rejection !== undefined) announce(chatKey, rejection);
    return;
  }

  const added = accepted.map((file) => {
    const previewUrl = isInlineImage(file.type)
      ? URL.createObjectURL(file)
      : undefined;
    return { key: v4(), file, previewUrl } satisfies Attachment;
  });
  attachments.update(chatKey, (current) => [...current, ...added]);
  const names = accepted.map((file) => file.name).join(", ");
  const attached = i18n._(msg`Attached ${names}.`);
  announce(
    chatKey,
    rejection === undefined ? attached : `${attached} ${rejection}`,
  );
}

export function useAttachments(chatKey: string) {
  const { i18n } = useLingui();
  const items = useAttachmentItems(chatKey);
  const problem = useAttachmentProblem(chatKey);
  const announcement = useAttachmentAnnouncement(chatKey);

  function remove(key: string) {
    attachmentProblems.set(chatKey, undefined);
    const item = attachments.get(chatKey).find((entry) => entry.key === key);
    if (item === undefined) return;
    revokePreview(item);
    const name = item.file.name;
    announce(chatKey, i18n._(msg`Removed ${name}.`));
    attachments.update(chatKey, (current) =>
      current.filter((entry) => entry.key !== key),
    );
  }

  function clear() {
    attachmentProblems.set(chatKey, undefined);
    for (const item of attachments.get(chatKey)) revokePreview(item);
    attachments.set(chatKey, attachments.empty);
  }

  return {
    items,
    files: items.map((item) => item.file),
    problem,
    announcement,
    add: (files: readonly File[]) => {
      addAttachments(i18n, chatKey, files);
    },
    report: (text: string, options?: { appSettings?: boolean }) => {
      reportProblem(chatKey, text, options);
    },
    remove,
    clear,
  };
}
