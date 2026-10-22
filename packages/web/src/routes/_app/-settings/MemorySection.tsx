import { useLingui } from "@lingui/react";
import { Trans, useLingui as useLinguiMacro } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  type MemoryEntryDto,
  NOTE_CONTENT_MAX_LENGTH,
  PINNED_NOTES_MAX_LENGTH,
} from "@/definitions/memory.defn";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";

const queryKey = ["memory"] as const;

function useFormatNumber() {
  const { i18n } = useLingui();
  const format = new Intl.NumberFormat(i18n.locale);
  return (value: number) => format.format(value);
}

const ANNOUNCE_DELAY_MS = 750;

type Removal = "deleted" | "missing";

export function MemorySection() {
  const formatNumber = useFormatNumber();
  const [removal, setRemoval] = useState<{
    key: number;
    kind: Removal | null;
  }>({ key: 0, kind: null });
  const removalRef = useRef<HTMLDivElement>(null);

  function announceRemoval(kind: Removal) {
    flushSync(() => {
      setRemoval((current) => ({ key: current.key + 1, kind }));
    });
    removalRef.current?.focus();
  }

  function clearRemoval() {
    setRemoval((current) =>
      current.kind === null ? current : { key: current.key, kind: null },
    );
  }
  const memory = useQuery({
    queryKey,
    queryFn: () => client.memory.list(),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const notes = memory.data?.entries ?? [];
  const used = formatNumber(memory.data?.pinnedLength ?? 0);
  const limit = formatNumber(PINNED_NOTES_MAX_LENGTH);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>
            <Trans>Memory</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          <Trans>
            Notes the assistant keeps about you. Pinned notes are always in its
            context. It searches the other notes when it needs them.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div
          ref={removalRef}
          tabIndex={-1}
          role="status"
          className="text-sm text-muted-foreground outline-none empty:hidden"
        >
          {removal.kind === null ? null : (
            <p key={removal.key}>
              {removal.kind === "deleted" ? (
                <Trans>Note deleted.</Trans>
              ) : (
                <Trans>This note was deleted in the meantime.</Trans>
              )}
            </p>
          )}
        </div>
        {memory.data === undefined ? (
          <div role="status" className="flex flex-col items-start gap-3">
            {memory.isError && !memory.isFetching ? (
              <>
                <p className="text-destructive">
                  <Trans>Could not load the memory. Try again.</Trans>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void memory.refetch()}
                >
                  <Trans>Try again</Trans>
                </Button>
              </>
            ) : (
              <p className="text-muted-foreground">
                <Trans>Loading memory…</Trans>
              </p>
            )}
          </div>
        ) : notes.length === 0 ? (
          <div className="flex flex-col items-start gap-2 text-sm">
            <p className="text-muted-foreground">
              <Trans>
                The assistant has no notes yet. Tell it about yourself, or ask
                it to remember something.
              </Trans>
            </p>
            <Link
              to="/"
              className="inline-flex min-h-6 items-center font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              <Trans>Talk to the assistant</Trans>
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">
              <Trans>
                Pinned notes use {used} of {limit} characters.
              </Trans>
            </p>
            <ul className="flex flex-col gap-3">
              {notes.map((note) => (
                <li key={note.id}>
                  <NoteItem
                    note={note}
                    onEditStart={clearRemoval}
                    onRemoved={announceRemoval}
                  />
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

type Problem =
  | { kind: "empty" }
  | { kind: "long" }
  | { kind: "budget"; used: number; limit: number }
  | { kind: "server" };

type Feedback = "saved" | "error";

function NoteItem({
  note,
  onEditStart,
  onRemoved,
}: {
  note: MemoryEntryDto;
  onEditStart: () => void;
  onRemoved: (removal: Removal) => void;
}) {
  const queryClient = useQueryClient();
  const { i18n } = useLingui();
  const { t } = useLinguiMacro();
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(note.content);
  const [pinned, setPinned] = useState(note.pinned);
  const [base, setBase] = useState({
    content: note.content,
    pinned: note.pinned,
  });
  const [problem, setProblem] = useState<Problem | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const submittingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const contentId = `${id}-content`;
  const countId = `${id}-count`;
  const errorId = `${id}-error`;
  const pinnedId = `${id}-pinned`;
  const textId = `${id}-text`;
  const length = content.trim().length;
  const countText = useCharacterCountText(length);
  const [spokenCount, setSpokenCount] = useState({ key: 0, text: "" });

  const announcedCountRef = useRef<string | null>(null);

  useEffect(() => {
    if (!editing) {
      announcedCountRef.current = null;
      return;
    }
    if (announcedCountRef.current === null) {
      announcedCountRef.current = countText;
      return;
    }
    if (announcedCountRef.current === countText) return;
    const timer = setTimeout(() => {
      announcedCountRef.current = countText;
      setSpokenCount((current) => ({ key: current.key + 1, text: countText }));
    }, ANNOUNCE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [editing, countText]);
  const update = useMutation({
    mutationFn: (changes: { content?: string; pinned?: boolean }) =>
      client.memory.updateNote({ id: note.id, ...changes }),
    gcTime: 0,
  });
  const remove = useMutation({
    mutationFn: () => client.memory.delete({ id: note.id }),
    gcTime: 0,
  });
  const busy = update.isPending || remove.isPending;
  const updatedAt = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(note.updatedAt);

  function startEditing() {
    onEditStart();
    flushSync(() => {
      setBase({ content: note.content, pinned: note.pinned });
      setContent(note.content);
      setPinned(note.pinned);
      setProblem(null);
      setFeedback(null);
      setEditing(true);
    });
    textareaRef.current?.focus();
  }

  function stopEditing(next: Feedback | null) {
    flushSync(() => {
      setEditing(false);
      setProblem(null);
      setFeedback(next);
    });
    if (next === null) editRef.current?.focus();
    else feedbackRef.current?.focus();
  }

  function showProblem(next: Problem) {
    flushSync(() => {
      setProblem(next);
      setFeedback(null);
    });
    textareaRef.current?.focus();
  }

  async function save() {
    if (submittingRef.current) return;
    if (length === 0) {
      showProblem({ kind: "empty" });
      return;
    }
    if (length > NOTE_CONTENT_MAX_LENGTH) {
      showProblem({ kind: "long" });
      return;
    }
    const changes = {
      ...(content.trim() === base.content ? {} : { content }),
      ...(pinned === base.pinned ? {} : { pinned }),
    };
    if (Object.keys(changes).length === 0) {
      stopEditing(null);
      return;
    }
    submittingRef.current = true;
    try {
      await update.mutateAsync(changes);
      await queryClient.invalidateQueries({ queryKey });
      stopEditing("saved");
    } catch (error) {
      const code = error instanceof ORPCError ? String(error.code) : undefined;
      if (code === "MEMORY_NOT_FOUND") {
        await queryClient.invalidateQueries({ queryKey });
        onRemoved("missing");
      } else if (code === "PINNED_BUDGET_EXCEEDED") {
        showProblem(budgetProblem(error));
      } else if (code === "INVALID_MEMORY" || code === "BAD_REQUEST") {
        showProblem({ kind: "server" });
      } else {
        flushSync(() => {
          setFeedback("error");
        });
        feedbackRef.current?.focus();
      }
    } finally {
      update.reset();
      submittingRef.current = false;
    }
  }

  async function deleteNote() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    try {
      await remove.mutateAsync();
      await queryClient.invalidateQueries({ queryKey });
      onRemoved("deleted");
    } catch (error) {
      const code = error instanceof ORPCError ? String(error.code) : undefined;
      if (code === "MEMORY_NOT_FOUND") {
        await queryClient.invalidateQueries({ queryKey });
        onRemoved("missing");
        return;
      }
      flushSync(() => {
        setFeedback("error");
      });
      feedbackRef.current?.focus();
    } finally {
      remove.reset();
      submittingRef.current = false;
    }
  }

  return (
    <article className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      {editing ? (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-col gap-2">
            <label htmlFor={contentId} className="font-medium">
              <Trans>Note</Trans>
            </label>
            <textarea
              ref={textareaRef}
              id={contentId}
              value={content}
              rows={3}
              readOnly={busy}
              aria-describedby={
                problem === null ? countId : `${errorId} ${countId}`
              }
              aria-invalid={problem === null ? undefined : true}
              onChange={(event) => {
                setContent(event.target.value);
                setProblem(null);
              }}
              className="rounded-md border border-input bg-background px-3 py-2 text-base outline-none read-only:opacity-50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
            />
            <p id={countId} className="text-sm text-muted-foreground">
              {countText}
            </p>
            {problem === null ? null : (
              <p id={errorId} className="text-sm text-destructive">
                <ProblemText problem={problem} />
              </p>
            )}
            <div aria-live="polite" className="sr-only">
              <p key={spokenCount.key}>{spokenCount.text}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              id={pinnedId}
              type="checkbox"
              checked={pinned}
              disabled={busy}
              onChange={(event) => {
                setPinned(event.target.checked);
                if (problem?.kind === "budget") setProblem(null);
              }}
              className="size-5"
            />
            <label htmlFor={pinnedId}>
              <Trans>Pin this note so the assistant always has it</Trans>
            </label>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" isPending={update.isPending}>
              <Trans>Save note</Trans>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              focusableWhenDisabled
              onClick={() => {
                stopEditing(null);
              }}
            >
              <Trans>Cancel</Trans>
            </Button>
          </div>
        </form>
      ) : (
        <>
          <p id={textId} className="text-base break-words whitespace-pre-wrap">
            {note.content}
          </p>
          <p className="text-sm text-muted-foreground">
            {note.pinned ? (
              <Trans>Pinned · Updated {updatedAt}</Trans>
            ) : (
              <Trans>Updated {updatedAt}</Trans>
            )}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              ref={editRef}
              type="button"
              variant="outline"
              aria-describedby={textId}
              disabled={busy}
              focusableWhenDisabled
              onClick={startEditing}
            >
              <Trans>Edit note</Trans>
            </Button>
            <ConfirmDialog
              trigger={
                <Button
                  type="button"
                  variant="outline"
                  aria-describedby={textId}
                  disabled={busy}
                  focusableWhenDisabled
                />
              }
              triggerLabel={t`Delete note`}
              title={t`Delete this note?`}
              confirmLabel={t`Delete note`}
              onConfirm={() => void deleteNote()}
            >
              <Trans>
                The assistant forgets this note. You cannot restore it.
              </Trans>
            </ConfirmDialog>
          </div>
        </>
      )}
      <p
        ref={feedbackRef}
        tabIndex={-1}
        role="status"
        className={
          feedback === "saved" || feedback === null
            ? "text-sm text-muted-foreground outline-none"
            : "text-sm text-destructive outline-none"
        }
      >
        <FeedbackText feedback={feedback} />
      </p>
    </article>
  );
}

function budgetProblem(error: unknown): Problem {
  const data: unknown = error instanceof ORPCError ? error.data : undefined;
  if (
    typeof data === "object" &&
    data !== null &&
    "used" in data &&
    "needed" in data &&
    "limit" in data &&
    typeof data.used === "number" &&
    typeof data.needed === "number" &&
    typeof data.limit === "number"
  ) {
    return { kind: "budget", used: data.used + data.needed, limit: data.limit };
  }
  return { kind: "server" };
}

function useCharacterCountText(length: number): string {
  const formatNumber = useFormatNumber();
  const { t } = useLinguiMacro();
  const max = formatNumber(NOTE_CONTENT_MAX_LENGTH);
  const over = length - NOTE_CONTENT_MAX_LENGTH;
  if (over > 0) {
    const count = formatNumber(over);
    return t`Over the limit by ${count}. Use at most ${max} characters.`;
  }
  const left = formatNumber(NOTE_CONTENT_MAX_LENGTH - length);
  return t`${left} characters left.`;
}

function ProblemText({ problem }: { problem: Problem }) {
  const formatNumber = useFormatNumber();
  const max = formatNumber(NOTE_CONTENT_MAX_LENGTH);
  switch (problem.kind) {
    case "empty":
      return <Trans>Enter the note.</Trans>;
    case "long":
      return <Trans>Shorten the note to {max} characters or fewer.</Trans>;
    case "budget": {
      const used = formatNumber(problem.used);
      const limit = formatNumber(problem.limit);
      return (
        <Trans>
          Pinned notes would use {used} of {limit} characters. Shorten or unpin
          other notes first, or save this note without a pin.
        </Trans>
      );
    }
    case "server":
      return (
        <Trans>The app did not accept this note. Check it and retry.</Trans>
      );
  }
}

function FeedbackText({ feedback }: { feedback: Feedback | null }) {
  switch (feedback) {
    case null:
      return null;
    case "saved":
      return <Trans>Note saved.</Trans>;
    case "error":
      return <Trans>Could not change the note. Try again.</Trans>;
  }
}
