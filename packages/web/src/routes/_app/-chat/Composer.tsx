import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { useLingui as useLinguiMacro } from "@lingui/react/macro";
import { cn } from "cn";
import { ArrowUpIcon, XIcon } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
  type SubmitEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { FILES_PER_MESSAGE_MAX } from "@/definitions/attachment.defn";
import {
  MESSAGE_TEXT_MAX_LENGTH,
  type MessageQuoteDto,
} from "@/definitions/message.defn";
import { formatFileSize } from "@/lib/formatFileSize";

import { AttachButton } from "./AttachButton";
import {
  cancelReply,
  finishDraft,
  moveDraftToMain,
  setDraft,
  swapDraft,
  useDraft,
  useDraftRecovery,
  useReplyTarget,
} from "./chatSession";
import { ComposerFiles } from "./ComposerFiles";
import { QuoteContent } from "./MessageQuote";
import { CopyText } from "./PendingStatus";
import type { Attachments } from "./useAttachments";
import { useCompositionGuard } from "./useCompositionGuard";

const COUNT_FROM = MESSAGE_TEXT_MAX_LENGTH - 2000;
const HINT_ANNOUNCE_DELAY_MS = 1000;

export function Composer({
  chatKey,
  onSend,
  canSend,
  blockedHint,
  onMoveToMain,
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
  onMoveToMain?: (() => void) | undefined;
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
  const { saved, edit, savedCorrection, restored } = useDraftRecovery(chatKey);
  const preview = saved?.text ?? "";
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const clientKey = edit?.clientKey;
  useLayoutEffect(() => {
    const field = textareaRef.current;
    if (field === null || clientKey === undefined) return;
    field.setSelectionRange(field.value.length, field.value.length);
    field.scrollTop = field.scrollHeight;
  }, [clientKey]);
  const composition = useCompositionGuard();
  const length = text.trim().length;
  const overLimit = length > MESSAGE_TEXT_MAX_LENGTH;
  const count = attachments.items.length;
  const restoredCount = restored?.count ?? 0;
  const empty = length === 0 && count === 0;
  const correction = savedCorrection || (edit?.correction === true && !empty);
  const blocked = !canSend || overLimit;
  const hintId = useId();
  const over = length - MESSAGE_TEXT_MAX_LENGTH;
  const remaining = MESSAGE_TEXT_MAX_LENGTH - length;
  const hint = overLimit
    ? t`${plural(over, { one: "# character too long", other: "# characters too long" })}`
    : (blockedHint ??
      (length > COUNT_FROM
        ? t`${plural(remaining, { one: "# character left", other: "# characters left" })}`
        : ""));
  const total = formatFileSize(
    attachments.files.reduce((bytes, file) => bytes + file.size, 0),
    i18n.locale,
  );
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
    if (!canSend || empty) {
      return;
    }
    if (overLimit) {
      speak(hint);
      textareaRef.current?.focus();
      return;
    }
    onSend(trimmed, attachments.files, replyTo ?? null);
    finishDraft(chatKey);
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
      <div className="pointer-events-auto mx-auto flex max-h-[calc(100dvh-6rem)] max-w-4xl flex-col rounded-2xl border border-input bg-card shadow-xs focus-within:border-ring">
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {saved !== undefined && (
            <div className="flex items-center gap-2 border-b py-1 ps-3.5 pe-1.5 text-sm">
              <p className="min-w-0 flex-1 truncate" title={preview}>
                {t`Your other draft is kept`}
                {preview !== "" && (
                  <span className="text-muted-foreground">{t`: ${preview}`}</span>
                )}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-primary pointer-coarse:h-11"
                onClick={() => {
                  swapDraft(chatKey);
                  textareaRef.current?.focus();
                }}
              >
                {text === "" && count === 0 && replyTo === undefined
                  ? t`Restore`
                  : t`Swap`}
              </Button>
            </div>
          )}
          {replyTo !== undefined && (
            <div className="flex items-center gap-1 border-b py-1 ps-3.5 pe-1.5">
              <div
                id={replyId}
                className="flex min-w-0 flex-1 items-center gap-2.5 py-1 text-sm [&_.line-clamp-2]:max-md:line-clamp-1"
              >
                <QuoteContent quote={replyTo} />
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-adaptive"
                aria-label={t`Cancel reply`}
                title={t`Cancel reply`}
                onClick={() => {
                  cancelReply(chatKey);
                  textareaRef.current?.focus();
                }}
              >
                <XIcon aria-hidden />
              </Button>
            </div>
          )}
          <ComposerFiles
            attachments={attachments}
            correction={correction}
            onRemove={(key) => {
              attachments.remove(key);
              textareaRef.current?.focus();
            }}
          />
        </div>
        <div className="shrink-0 px-1.5 pt-1.5">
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
            aria-invalid={overLimit}
            aria-describedby={
              replyTo === undefined ? hintId : `${replyId} ${hintId}`
            }
            placeholder={placeholder ?? t`Message the assistant`}
            rows={1}
            autoComplete="off"
            spellCheck
            className="field-sizing-content max-h-[min(12rem,32dvh)] min-h-11 w-full resize-none overflow-y-auto bg-transparent px-2.5 pt-2 text-base outline-none placeholder:text-muted-foreground"
          />
        </div>
        {onMoveToMain !== undefined && !empty && (
          <div className="flex flex-wrap justify-end px-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-primary pointer-coarse:h-11"
              onClick={() => {
                moveDraftToMain(chatKey);
                onMoveToMain();
              }}
            >
              {t`Move to Main chat`}
            </Button>
            {text !== "" && <CopyText text={text} />}
          </div>
        )}
        <div className="flex shrink-0 items-end gap-2 p-1.5">
          <AttachButton attachments={attachments} />
          <div className="min-w-0 flex-1 self-center text-sm text-muted-foreground tabular-nums">
            <p
              id={hintId}
              className={cn("empty:hidden", overLimit && "text-destructive")}
            >
              {hint}
            </p>
            {count > 1 && (
              <p>{t`${count} of ${FILES_PER_MESSAGE_MAX} files, ${total}`}</p>
            )}
          </div>
          <Button
            type="submit"
            size="icon-lg"
            className="disabled:bg-secondary disabled:text-muted-foreground disabled:opacity-100 aria-disabled:bg-secondary aria-disabled:text-muted-foreground aria-disabled:opacity-100 pointer-coarse:size-11"
            aria-label={t`Send`}
            aria-describedby={blocked ? hintId : undefined}
            disabled={empty || !canSend}
            aria-disabled={overLimit || undefined}
          >
            <ArrowUpIcon aria-hidden className="size-5" />
          </Button>
        </div>
      </div>
      <div role="status" className="sr-only">
        {correction &&
          t`The original message arrived. Your changes were not sent.`}
      </div>
      <div role="status" className="sr-only">
        {saved !== undefined && t`Your other draft is kept.`}
        {restored !== undefined && (
          <p
            key={restored.key}
          >{t`${plural(restoredCount, { one: "# file in the draft.", other: "# files in the draft." })}`}</p>
        )}
      </div>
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
