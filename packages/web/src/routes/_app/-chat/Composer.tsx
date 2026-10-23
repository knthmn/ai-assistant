import { useLingui } from "@lingui/react";
import { useLingui as useLinguiMacro } from "@lingui/react/macro";
import { ArrowUpIcon, FileIcon, PaperclipIcon, XIcon } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
  type SubmitEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { MESSAGE_TEXT_MAX_LENGTH } from "@/definitions/message.defn";
import { formatFileSize } from "@/lib/formatFileSize";

import type { Attachment, Attachments } from "./useAttachments";

const COUNT_FROM = MESSAGE_TEXT_MAX_LENGTH - 2000;
const HINT_ANNOUNCE_DELAY_MS = 1000;

export function Composer({
  onSend,
  canSend,
  attachments,
  ref,
}: {
  onSend: (text: string, files: File[]) => void;
  canSend: boolean;
  attachments: Attachments;
  ref: Ref<HTMLTextAreaElement>;
}) {
  const { t } = useLinguiMacro();
  const { i18n } = useLingui();
  const [text, setText] = useState("");
  const [attempted, setAttempted] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const length = text.trim().length;
  const overLimit = length > MESSAGE_TEXT_MAX_LENGTH;
  const tooLong = attempted && overLimit;
  const numberFormat = new Intl.NumberFormat(i18n.locale);
  const over = numberFormat.format(length - MESSAGE_TEXT_MAX_LENGTH);
  const remaining = numberFormat.format(
    Math.max(0, MESSAGE_TEXT_MAX_LENGTH - length),
  );
  const hint = !canSend
    ? t`You can send once the messages have loaded.`
    : overLimit
      ? t`The message is ${over} characters too long. Shorten it to send it.`
      : length > COUNT_FROM
        ? t`${remaining} characters left`
        : "";
  const [spokenHint, setSpokenHint] = useState({ key: 0, text: "" });

  function speak(value: string) {
    setSpokenHint((current) => ({ key: current.key + 1, text: value }));
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      speak(hint);
    }, HINT_ANNOUNCE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [hint]);

  function submit() {
    const trimmed = text.trim();
    if (!canSend || (trimmed.length === 0 && attachments.items.length === 0)) {
      return;
    }
    if (overLimit) {
      setAttempted(true);
      speak(hint);
      textareaRef.current?.focus();
      return;
    }
    onSend(trimmed, attachments.files);
    setText("");
    setAttempted(false);
    attachments.clear();
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData.files);
    if (files.length > 0) attachments.add(files);
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing &&
      !composing.current &&
      window.matchMedia("(pointer: fine)").matches
    ) {
      event.preventDefault();
      submit();
    }
  }

  function setRefs(element: HTMLTextAreaElement | null) {
    textareaRef.current = element;
    if (typeof ref === "function") ref(element);
    else if (ref !== null) ref.current = element;
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6 md:pb-4"
    >
      <div className="mx-auto flex max-w-4xl flex-col gap-2 rounded-2xl bg-card p-2 shadow-lg has-[textarea:focus-visible]:ring-2 has-[textarea:focus-visible]:ring-ring/40 has-[textarea[aria-invalid=true]]:ring-2 has-[textarea[aria-invalid=true]]:ring-destructive/60">
        {attachments.items.length > 0 && (
          <ul
            aria-label={t`Attached files`}
            className="flex flex-wrap gap-2 px-1 pt-1"
          >
            {attachments.items.map((item) => (
              <AttachmentChip
                key={item.key}
                item={item}
                onRemove={() => {
                  attachments.remove(item.key);
                  textareaRef.current?.focus();
                }}
              />
            ))}
          </ul>
        )}
        <textarea
          ref={setRefs}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            setTimeout(() => {
              composing.current = false;
            });
          }}
          aria-label={t`Message`}
          aria-invalid={tooLong}
          aria-describedby="composer-hint"
          placeholder={t`Message the assistant`}
          rows={1}
          autoComplete="off"
          spellCheck
          className="field-sizing-content max-h-48 min-h-11 w-full resize-none bg-transparent px-2.5 pt-2 text-base outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-center justify-between gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            tabIndex={-1}
            aria-hidden
            className="hidden"
            onChange={(event) => {
              attachments.add(Array.from(event.target.files ?? []));
              event.target.value = "";
            }}
          />
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className="size-10 rounded-full"
            aria-label={t`Attach files`}
            onClick={() => {
              fileInputRef.current?.click();
            }}
          >
            <PaperclipIcon className="size-[1.125rem]" />
          </Button>
          <Button
            type="submit"
            size="icon"
            className="size-10 rounded-full"
            aria-label={t`Send`}
            disabled={!canSend}
          >
            <ArrowUpIcon className="size-5" />
          </Button>
        </div>
      </div>
      <p className="mx-auto mt-1 max-w-4xl px-2 text-sm text-destructive empty:hidden">
        {attachments.problem}
      </p>
      <p
        id="composer-hint"
        className={
          tooLong
            ? "mx-auto mt-1 max-w-4xl px-2 text-sm text-destructive empty:hidden"
            : "mx-auto mt-1 max-w-4xl px-2 text-sm text-muted-foreground empty:hidden"
        }
      >
        {hint}
      </p>
      <div aria-live="polite" className="sr-only">
        <p key={spokenHint.key}>{spokenHint.text}</p>
      </div>
      <div aria-live="polite" className="sr-only">
        <p key={attachments.announcement.key}>
          {attachments.announcement.text}
        </p>
      </div>
    </form>
  );
}

function AttachmentChip({
  item,
  onRemove,
}: {
  item: Attachment;
  onRemove: () => void;
}) {
  const { t } = useLinguiMacro();
  const { i18n } = useLingui();
  const name = item.file.name;

  return (
    <li className="flex max-w-full min-w-0 items-center gap-2 rounded-xl bg-muted py-1 ps-1 pe-1">
      {item.previewUrl === undefined ? (
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-card">
          <FileIcon className="size-5 text-muted-foreground" />
        </span>
      ) : (
        <img
          src={item.previewUrl}
          alt=""
          className="size-10 shrink-0 rounded-lg object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
        />
      )}
      <span className="flex min-w-0 flex-col text-sm">
        <span className="max-w-48 truncate" title={name}>
          {name}
        </span>
        <span className="text-xs text-muted-foreground">
          {formatFileSize(item.file.size, i18n.locale)}
        </span>
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8"
        aria-label={t`Remove ${name}`}
        onClick={onRemove}
      >
        <XIcon />
      </Button>
    </li>
  );
}
