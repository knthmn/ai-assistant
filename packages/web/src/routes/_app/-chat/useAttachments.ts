import { useLingui as useLinguiMacro } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";
import { v4 } from "uuid";

import {
  FILE_MAX_BYTES,
  FILES_PER_MESSAGE_MAX,
  isInlineImage,
} from "@/definitions/attachment.defn";

export type Attachment = {
  key: string;
  file: File;
  previewUrl: string | undefined;
};

export type Attachments = ReturnType<typeof useAttachments>;

export function useAttachments() {
  const { t } = useLinguiMacro();
  const [items, setItems] = useState<Attachment[]>([]);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [announcement, setAnnouncement] = useState({ key: 0, text: "" });
  const urls = useRef(new Set<string>());

  useEffect(() => {
    const created = urls.current;
    return () => {
      for (const url of created) URL.revokeObjectURL(url);
      created.clear();
    };
  }, []);

  function announce(text: string) {
    setAnnouncement((current) => ({ key: current.key + 1, text }));
  }

  function revoke(item: Attachment) {
    if (item.previewUrl === undefined) return;
    URL.revokeObjectURL(item.previewUrl);
    urls.current.delete(item.previewUrl);
  }

  function add(files: readonly File[]) {
    const maxSize = `${String(FILE_MAX_BYTES / 1024 / 1024)} MB`;
    const maxCount = FILES_PER_MESSAGE_MAX;
    const tooLarge = files.filter((file) => file.size > FILE_MAX_BYTES);
    const fitting = files.filter((file) => file.size <= FILE_MAX_BYTES);
    const room = Math.max(0, FILES_PER_MESSAGE_MAX - items.length);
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
    setProblem(rejection);
    if (rejection !== undefined) announce(rejection);
    if (accepted.length === 0) return;

    const added = accepted.map((file) => {
      const previewUrl = isInlineImage(file.type)
        ? URL.createObjectURL(file)
        : undefined;
      if (previewUrl !== undefined) urls.current.add(previewUrl);
      return { key: v4(), file, previewUrl };
    });
    setItems((current) => [...current, ...added]);
    const names = accepted.map((file) => file.name).join(", ");
    const attached = t`Attached ${names}.`;
    announce(rejection === undefined ? attached : `${attached} ${rejection}`);
  }

  function remove(key: string) {
    setProblem(undefined);
    const item = items.find((entry) => entry.key === key);
    if (item === undefined) return;
    revoke(item);
    const name = item.file.name;
    announce(t`Removed ${name}.`);
    setItems((current) => current.filter((entry) => entry.key !== key));
  }

  function clear() {
    setProblem(undefined);
    for (const item of items) revoke(item);
    setItems([]);
  }

  return {
    items,
    files: items.map((item) => item.file),
    problem,
    announcement,
    add,
    remove,
    clear,
  };
}
