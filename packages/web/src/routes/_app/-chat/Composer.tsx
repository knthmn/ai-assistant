import { useLingui } from "@lingui/react";
import { useLingui as useLinguiMacro } from "@lingui/react/macro";
import { ArrowUpIcon, XIcon } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
  type SubmitEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { textLinkClass } from "@/components/ui/text-link";
import {
  MESSAGE_TEXT_MAX_LENGTH,
  type MessageQuoteDto,
} from "@/definitions/message.defn";
import { openNativeAppSettings } from "@/lib/camera";

import { AttachButton } from "./AttachButton";
import { cancelReply, setDraft, useDraft, useReplyTarget } from "./chatSession";
import { FileChip } from "./FileChip";
import { QuoteBar } from "./MessageQuote";
import type { Attachments } from "./useAttachments";
import { useCompositionGuard } from "./useCompositionGuard";

const COUNT_FROM = MESSAGE_TEXT_MAX_LENGTH - 2000;
const HINT_ANNOUNCE_DELAY_MS = 1000;

export function Composer({
  chatKey,
  onSend,
  canSend,
  blockedHint,
  attachments,
  label,
  placeholder,
  ref,
}: {
  label?: string | undefined;
  placeholder?: string | undefined;
  chatKey: string;
  onSend: (
    text: string,
    files: File[],
    replyTo: MessageQuoteDto | null,
  ) => void;
  canSend: boolean;
  blockedHint?: string | undefined;
  attachments: Attachments;
  ref: Ref<HTMLTextAreaElement>;
}) {
  const { t } = useLinguiMacro();
  const { i18n } = useLingui();
  const text = useDraft(chatKey);
  const replyTo = useReplyTarget(chatKey);
  const replyId = useId();
  function setText(value: string) {
    setDraft(chatKey, value);
  }
  const [attempted, setAttempted] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composition = useCompositionGuard();
  const length = text.trim().length;
  const overLimit = length > MESSAGE_TEXT_MAX_LENGTH;
  const tooLong = attempted && overLimit;
  const numberFormat = new Intl.NumberFormat(i18n.locale);
  const over = numberFormat.format(length - MESSAGE_TEXT_MAX_LENGTH);
  const remaining = numberFormat.format(
    Math.max(0, MESSAGE_TEXT_MAX_LENGTH - length),
  );
  const hintId = useId();
  const hint = !canSend
    ? (blockedHint ?? t`You can send once the messages have loaded.`)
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
    onSend(trimmed, attachments.files, replyTo ?? null);
    setText("");
    cancelReply(chatKey);
    setAttempted(false);
    attachments.clear();
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData.files);
    if (files.length === 0) return;
    const hasText = event.clipboardData.getData("text/plain").trim() !== "";
    if (hasText && files.every((file) => file.type.startsWith("image/"))) {
      return;
    }
    event.preventDefault();
    attachments.add(files);
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Escape" &&
      replyTo !== undefined &&
      !composition.isComposing(event)
    ) {
      event.preventDefault();
      event.stopPropagation();
      cancelReply(chatKey);
      return;
    }
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !composition.isComposing(event) &&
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
      <div className="pointer-events-auto mx-auto flex max-w-4xl flex-col gap-2 rounded-2xl bg-card p-2 shadow-md has-[textarea:focus-visible]:ring-2 has-[textarea:focus-visible]:ring-ring/40 has-[textarea[aria-invalid=true]]:ring-2 has-[textarea[aria-invalid=true]]:ring-destructive/60">
        {replyTo !== undefined && (
          <div className="flex items-center gap-1">
            <QuoteBar id={replyId} quote={replyTo} />
            <Button
              type="button"
              variant="ghost"
              size="icon-adaptive"
              aria-label={t`Cancel reply`}
              onClick={() => {
                cancelReply(chatKey);
                textareaRef.current?.focus();
              }}
            >
              <XIcon />
            </Button>
          </div>
        )}
        {attachments.items.length > 0 && (
          <ul
            aria-label={t`Attached files`}
            className="flex flex-wrap gap-2 px-1 pt-1"
          >
            {attachments.items.map((item) => (
              <li key={item.key} className="max-w-full min-w-0">
                <FileChip
                  name={item.file.name}
                  size={item.file.size}
                  mediaType={item.file.type}
                  previewUrl={item.previewUrl}
                  onRemove={() => {
                    attachments.remove(item.key);
                    textareaRef.current?.focus();
                  }}
                />
              </li>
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
          {...composition.handlers}
          aria-label={label ?? t`Message`}
          aria-invalid={tooLong}
          aria-describedby={
            replyTo === undefined ? hintId : `${replyId} ${hintId}`
          }
          placeholder={placeholder ?? t`Message the assistant`}
          rows={1}
          autoComplete="off"
          spellCheck
          className="field-sizing-content max-h-48 min-h-11 w-full resize-none bg-transparent px-2.5 pt-2 text-base outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-center justify-between gap-2">
          <AttachButton attachments={attachments} />
          <Button
            type="submit"
            size="icon-lg"
            aria-label={t`Send`}
            disabled={
              !canSend || (length === 0 && attachments.items.length === 0)
            }
          >
            <ArrowUpIcon className="size-5" />
          </Button>
        </div>
      </div>
      {attachments.problem === undefined ? null : (
        <p className="pointer-events-auto mx-auto mt-1 max-w-4xl px-2 text-sm text-destructive">
          {attachments.problem.text}
          {attachments.problem.appSettings ? (
            <>
              {" "}
              <button
                type="button"
                className={textLinkClass}
                onClick={() => {
                  openNativeAppSettings().catch(() => {
                    attachments.report(
                      t`The app settings did not open. Open them from the Android settings.`,
                    );
                  });
                }}
              >
                {t`Open app settings`}
              </button>
            </>
          ) : null}
        </p>
      )}
      <p
        id={hintId}
        className={
          tooLong
            ? "pointer-events-auto mx-auto mt-1 max-w-4xl px-2 text-sm text-destructive empty:hidden"
            : "pointer-events-auto mx-auto mt-1 max-w-4xl px-2 text-sm text-muted-foreground empty:hidden"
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
