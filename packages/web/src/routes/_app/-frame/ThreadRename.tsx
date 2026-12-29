import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useContext,
  useId,
  useLayoutEffect,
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

import { useCompositionGuard } from "../-chat/useCompositionGuard";

type Draft = {
  value: string;
  state: "editing" | "saving" | "failed";
  showButtons: boolean;
};

const DraftContext = createContext<{
  drafts: ReadonlyMap<string, Draft>;
  setDraft: (id: string, draft: Draft | undefined) => void;
} | null>(null);

export function ThreadDrafts({ children }: { children: ReactNode }) {
  const [drafts, setDrafts] = useState(() => new Map<string, Draft>());
  function setDraft(id: string, draft: Draft | undefined) {
    setDrafts((previous) => {
      const next = new Map(previous);
      if (draft === undefined) next.delete(id);
      else next.set(id, draft);
      return next;
    });
  }
  return <DraftContext value={{ drafts, setDraft }}>{children}</DraftContext>;
}

export function ThreadRename({
  thread,
  onDone,
}: {
  thread: ThreadSummaryDto;
  onDone: (restoreFocus: boolean, title: string) => void;
}) {
  const { t } = useLingui();
  const context = useContext(DraftContext);
  if (context === null) throw new Error("Missing ThreadDrafts");
  const { drafts, setDraft } = context;
  const { value, state, showButtons } = drafts.get(thread.id) ?? {
    value: thread.title,
    state: "editing",
    showButtons: false,
  };
  const title = normalizeThreadTitle(value);
  const length = title.length;
  const long = length > THREAD_TITLE_MAX_LENGTH;
  const saving = state === "saving";
  const failed = state === "failed";
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const problemId = useId();
  const composition = useCompositionGuard();
  const rename = useMutation({
    mutationFn: ({ title }: { title: string; restoreFocus: boolean }) =>
      client.chat.updateThread({ id: thread.id, title }),
    onSuccess: (updated, { restoreFocus }) => {
      setDraft(thread.id, undefined);
      onDone(restoreFocus, updated.title);
    },
    onError: () => {
      setDraft(thread.id, { value, state: "failed", showButtons: true });
      if (form.current === null) {
        toast.error(
          t`Could not rename the thread. Choose Rename in the thread list to try again.`,
        );
      }
    },
  });
  const problem = long || failed;
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  useLayoutEffect(() => {
    form.current?.scrollIntoView({ block: "nearest" });
  }, [problem]);

  function save(restoreFocus: boolean) {
    if (saving) return;
    if (long) {
      input.current?.focus();
      return;
    }
    if (title === thread.title) {
      setDraft(thread.id, undefined);
      onDone(restoreFocus, title);
      return;
    }
    setDraft(thread.id, { value, state: "saving", showButtons });
    rename.mutate({ title, restoreFocus });
  }

  function cancel() {
    if (saving) return;
    setDraft(thread.id, undefined);
    onDone(true, thread.title);
  }

  return (
    <form
      ref={form}
      data-thread-input=""
      className="p-1"
      onSubmit={(event) => {
        event.preventDefault();
        save(true);
      }}
    >
      <Input
        ref={input}
        aria-label={t`Thread title`}
        placeholder={t`Unnamed thread`}
        value={value}
        readOnly={saving}
        aria-busy={saving}
        aria-invalid={long || undefined}
        aria-describedby={problem ? problemId : undefined}
        className="h-9 w-full rounded-md bg-transparent px-2 md:text-sm pointer-coarse:h-11"
        onBlur={(event) => {
          if (!form.current?.contains(event.relatedTarget) && !problem)
            save(false);
        }}
        onChange={(event) => {
          const next = event.currentTarget.value;
          setDraft(thread.id, {
            value: next,
            state: "editing",
            showButtons:
              showButtons ||
              normalizeThreadTitle(next).length > THREAD_TITLE_MAX_LENGTH,
          });
        }}
        onKeyDown={(event) => {
          if (composition.isComposing(event)) return;
          if (event.key === "Tab" && !showButtons) {
            event.preventDefault();
            save(true);
          }
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }
        }}
        {...composition.handlers}
      />
      <p
        role="status"
        id={problemId}
        className="px-2 text-xs text-destructive not-empty:pt-1"
      >
        {long
          ? t`At most ${THREAD_TITLE_MAX_LENGTH} characters, now ${length}.`
          : failed
            ? t`Could not rename the thread.`
            : null}
      </p>
      {showButtons && (
        <div className="flex gap-2 px-1 pt-1.5 pb-1">
          <Button
            type="submit"
            variant="outline"
            className="h-8 bg-transparent pointer-coarse:h-11"
            isPending={saving}
          >
            {failed ? <Trans>Try again</Trans> : <Trans>Save</Trans>}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="h-8 pointer-coarse:h-11"
            disabled={saving}
            onClick={cancel}
          >
            <Trans>Cancel</Trans>
          </Button>
        </div>
      )}
    </form>
  );
}
