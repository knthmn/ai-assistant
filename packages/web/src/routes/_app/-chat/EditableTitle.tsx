import { useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { PencilIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  normalizeThreadTitle,
  THREAD_TITLE_MAX_LENGTH,
  type ThreadSummaryDto,
} from "@/definitions/thread.defn";
import { client } from "@/lib/orpc";

import {
  ThreadSwitcher,
  useTitleSwitchesThreads,
} from "../-frame/ThreadSwitcher";
import { PanelHeading } from "./PanelHeader";
import { ThreadTitle } from "./ThreadTitle";
import { useCompositionGuard } from "./useCompositionGuard";

export function EditableTitle({
  thread,
  fallback,
  editing,
  onEditingChange,
  focusActions,
}: {
  thread: ThreadSummaryDto | undefined;
  fallback: ReactNode;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  focusActions: () => void;
}) {
  const { t } = useLingui();
  const errorId = useId();
  const switches = useTitleSwitchesThreads(true);
  const [draft, setDraft] = useState<string>();
  const value = draft ?? thread?.title ?? "";
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const startedHere = useRef(false);
  const composition = useCompositionGuard();
  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
      return;
    }
    const button = startedHere.current ? buttonRef.current : null;
    startedHere.current = false;
    if (!returnFocus.current) return;
    returnFocus.current = false;
    if (button === null) focusActions();
    else button.focus();
  }, [editing, focusActions]);
  const rename = useMutation({
    mutationFn: (input: { id: string; title: string }) =>
      client.chat.updateThread(input),
    onError: () => {
      toast.error(t`Could not rename the thread.`);
    },
  });

  const title = normalizeThreadTitle(value);
  const tooLong = title.length > THREAD_TITLE_MAX_LENGTH;

  function close(focusButton: boolean) {
    returnFocus.current = focusButton;
    setDraft(undefined);
    onEditingChange(false);
  }

  function save(focusButton: boolean) {
    if (thread === undefined || tooLong) return;
    close(focusButton);
    if (title !== thread.title) rename.mutate({ id: thread.id, title });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (composition.isComposing(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      save(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    }
  }

  if (editing && thread !== undefined) {
    return (
      <div className="relative min-w-0 flex-1">
        <Input
          ref={inputRef}
          aria-label={t`Thread title`}
          value={value}
          aria-invalid={tooLong || undefined}
          aria-describedby={tooLong ? errorId : undefined}
          placeholder={t`Unnamed thread`}
          className="font-semibold"
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onBlur={() => {
            if (tooLong) close(false);
            else save(false);
          }}
          onKeyDown={handleKeyDown}
          {...composition.handlers}
        />
        {tooLong && (
          <p
            id={errorId}
            role="alert"
            className="absolute inset-x-0 top-full z-10 mt-1 rounded-md bg-popover px-2 py-1 text-xs text-destructive shadow-md"
          >
            {t`The title can have at most ${THREAD_TITLE_MAX_LENGTH} characters.`}
          </p>
        )}
      </div>
    );
  }

  const shown =
    thread === undefined
      ? undefined
      : rename.isPending
        ? rename.variables.title
        : thread.title;
  const heading =
    shown === undefined ? fallback : <ThreadTitle title={shown} />;
  return (
    <>
      <PanelHeading title={shown || undefined}>
        {switches ? <ThreadSwitcher>{heading}</ThreadSwitcher> : heading}
      </PanelHeading>
      {thread !== undefined && !switches && (
        <Button
          type="button"
          ref={buttonRef}
          variant="ghost"
          size="icon-adaptive"
          aria-label={t`Rename thread`}
          className="shrink-0"
          onClick={() => {
            startedHere.current = true;
            onEditingChange(true);
          }}
        >
          <PencilIcon aria-hidden />
        </Button>
      )}
    </>
  );
}
