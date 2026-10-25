import { useLingui } from "@lingui/react";
import { Trans, useLingui as useLinguiMacro } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { ItemCard, ItemMenu, useItemMenu } from "@/components/layout/item";
import { Actions, ItemList, PageSection } from "@/components/layout/section";
import {
  EmptyState,
  LoadState,
  StatusMessage,
} from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldHelp,
  FieldLabel,
} from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { MenuItem, MenuSeparator } from "@/components/ui/menu";
import {
  type MemoryEntryDto,
  NOTE_CONTENT_MAX_LENGTH,
} from "@/definitions/memory.defn";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "../-settings/ConfirmDialog";
import {
  type Removal,
  RemovalStatus,
  useFormatNumber,
  useRemovalStatus,
} from "../-settings/settingsShared";
import { CountAnnouncement, useCharacterCountText } from "./characterCount";

const queryKey = ["memory"] as const;

export function NotesSection() {
  const removal = useRemovalStatus();
  const memory = useQuery({
    queryKey,
    queryFn: () => client.memory.list(),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const notes = memory.data?.entries ?? [];

  return (
    <PageSection
      title={<Trans>Notes</Trans>}
      description={
        <Trans>
          Notes the assistant keeps about you. It searches them when it needs
          them.
        </Trans>
      }
    >
      <RemovalStatus
        removal={removal.removal}
        statusRef={removal.ref}
        deleted={<Trans>Note deleted.</Trans>}
        missing={<Trans>This note was deleted in the meantime.</Trans>}
      />
      {memory.data === undefined ? (
        <LoadState
          failed={memory.isError && !memory.isFetching}
          onRetry={() => void memory.refetch()}
          loading={<Trans>Loading notes…</Trans>}
          error={<Trans>Could not load the notes. Try again.</Trans>}
        />
      ) : notes.length === 0 ? (
        <EmptyState>
          <Trans>
            The assistant has no notes yet. Tell it about yourself, or ask it to
            remember something.
          </Trans>
        </EmptyState>
      ) : (
        <ItemList>
          {notes.map((note) => (
            <li key={note.id}>
              <NoteItem
                note={note}
                onEditStart={removal.clear}
                onRemoved={removal.announce}
              />
            </li>
          ))}
        </ItemList>
      )}
    </PageSection>
  );
}

type Problem = { kind: "empty" } | { kind: "long" } | { kind: "server" };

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
  const [base, setBase] = useState(note.content);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const submittingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const menu = useItemMenu();
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const contentId = `${id}-content`;
  const countId = `${id}-count`;
  const errorId = `${id}-error`;
  const textId = `${id}-text`;
  const length = content.trim().length;
  const countText = useCharacterCountText(length, NOTE_CONTENT_MAX_LENGTH);
  const update = useMutation({
    mutationFn: (value: string) =>
      client.memory.updateNote({ id: note.id, content: value }),
    gcTime: 0,
  });
  const remove = useMutation({
    mutationFn: () => client.memory.delete({ id: note.id }),
    gcTime: 0,
  });
  const busy = update.isPending || remove.isPending;
  const excerpt = noteExcerpt(note.content);
  const updatedAt = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(note.updatedAt);

  function startEditing() {
    onEditStart();
    flushSync(() => {
      setBase(note.content);
      setContent(note.content);
      setProblem(null);
      setFeedback(null);
      setEditing(true);
    });
  }

  function stopEditing(next: Feedback | null) {
    flushSync(() => {
      setEditing(false);
      setProblem(null);
      setFeedback(next);
    });
    if (next === null) menu.triggerRef.current?.focus();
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
    if (content.trim() === base) {
      stopEditing(null);
      return;
    }
    submittingRef.current = true;
    try {
      await update.mutateAsync(content);
      await queryClient.invalidateQueries({ queryKey });
      stopEditing("saved");
    } catch (error) {
      const code = error instanceof ORPCError ? String(error.code) : undefined;
      if (code === "MEMORY_NOT_FOUND") {
        await queryClient.invalidateQueries({ queryKey });
        onRemoved("missing");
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
    <ItemCard labelledBy={editing ? contentId : textId}>
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {editing ? (
            <form
              className="flex flex-col gap-4"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <Field>
                <FieldLabel htmlFor={contentId}>
                  <Trans>Note</Trans>
                </FieldLabel>
                <Textarea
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
                />
                <FieldHelp id={countId}>{countText}</FieldHelp>
                {problem === null ? null : (
                  <FieldError id={errorId}>
                    <ProblemText problem={problem} />
                  </FieldError>
                )}
                <CountAnnouncement text={countText} active={editing} />
              </Field>
              <Actions>
                <Button type="submit" size="sm" isPending={update.isPending}>
                  <Trans>Save note</Trans>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  focusableWhenDisabled
                  onClick={() => {
                    stopEditing(null);
                  }}
                >
                  <Trans>Cancel</Trans>
                </Button>
              </Actions>
            </form>
          ) : (
            <>
              <p
                id={textId}
                className="text-base break-words whitespace-pre-wrap"
              >
                {note.content}
              </p>
              <p className="text-sm text-muted-foreground">
                <Trans>Updated {updatedAt}</Trans>
              </p>
            </>
          )}
        </div>
        <ItemMenu label={t`Actions for ${excerpt}`} control={menu}>
          <MenuItem
            disabled={busy || editing}
            onClick={() => {
              menu.focusOnClose(textareaRef);
              startEditing();
            }}
          >
            <Trans>Edit note</Trans>
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            variant="destructive"
            disabled={busy}
            onClick={() => {
              setConfirmingDelete(true);
            }}
          >
            <Trans>Delete note</Trans>
          </MenuItem>
        </ItemMenu>
      </div>
      <ConfirmDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        finalFocus={menu.triggerRef}
        title={t`Delete this note?`}
        confirmLabel={t`Delete note`}
        onConfirm={() => void deleteNote()}
      >
        <Trans>The assistant forgets this note. You cannot restore it.</Trans>
      </ConfirmDialog>
      <StatusMessage
        ref={feedbackRef}
        tone={feedback === "error" ? "error" : "muted"}
      >
        <FeedbackText feedback={feedback} />
      </StatusMessage>
    </ItemCard>
  );
}

const EXCERPT_MAX_LENGTH = 40;

function noteExcerpt(content: string): string {
  const line = content.trim().split("\n", 1)[0] ?? "";
  return line.length > EXCERPT_MAX_LENGTH
    ? `${line.slice(0, EXCERPT_MAX_LENGTH).trimEnd()}…`
    : line;
}

function ProblemText({ problem }: { problem: Problem }) {
  const formatNumber = useFormatNumber();
  const max = formatNumber(NOTE_CONTENT_MAX_LENGTH);
  switch (problem.kind) {
    case "empty":
      return <Trans>Enter the note.</Trans>;
    case "long":
      return <Trans>Shorten the note to {max} characters or fewer.</Trans>;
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
