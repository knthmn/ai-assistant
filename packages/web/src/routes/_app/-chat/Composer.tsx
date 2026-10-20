import { useLingui } from "@lingui/react";
import { useLingui as useLinguiMacro } from "@lingui/react/macro";
import { SendHorizontalIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type Ref,
  type SubmitEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { MESSAGE_TEXT_MAX_LENGTH } from "@/definitions/message.defn";

const COUNT_FROM = MESSAGE_TEXT_MAX_LENGTH - 2000;
const HINT_ANNOUNCE_DELAY_MS = 1000;

export function Composer({
  onSend,
  canSend,
  ref,
}: {
  onSend: (text: string) => void;
  canSend: boolean;
  ref: Ref<HTMLTextAreaElement>;
}) {
  const { t } = useLinguiMacro();
  const { i18n } = useLingui();
  const [text, setText] = useState("");
  const [attempted, setAttempted] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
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
    if (!canSend || trimmed.length === 0) return;
    if (overLimit) {
      setAttempted(true);
      speak(hint);
      textareaRef.current?.focus();
      return;
    }
    onSend(trimmed);
    setText("");
    setAttempted(false);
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
      className="border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div className="mx-auto flex max-w-3xl items-end gap-2">
        <textarea
          ref={setRefs}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
          onKeyDown={handleKeyDown}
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
          className="field-sizing-content max-h-48 min-h-10 flex-1 resize-none rounded-md border bg-background px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
        />
        <Button
          type="submit"
          size="icon"
          className="size-10"
          aria-label={t`Send`}
          disabled={!canSend}
        >
          <SendHorizontalIcon />
        </Button>
      </div>
      <p
        id="composer-hint"
        className={
          tooLong
            ? "mx-auto max-w-3xl text-sm text-destructive empty:hidden"
            : "mx-auto max-w-3xl text-sm text-muted-foreground empty:hidden"
        }
      >
        {hint}
      </p>
      <div aria-live="polite" className="sr-only">
        <p key={spokenHint.key}>{spokenHint.text}</p>
      </div>
    </form>
  );
}
