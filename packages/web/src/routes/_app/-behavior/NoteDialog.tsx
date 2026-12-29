import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { cn } from "cn";
import { CopyIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import {
  type MemoryEntryDto,
  type MemoryListDto,
  NOTE_CONTENT_MAX_LENGTH,
} from "@/definitions/memory.defn";
import { client } from "@/lib/orpc";

import { BehaviorDialog, useCopyText } from "./BehaviorDialog";
import { Problem } from "./BehaviorState";
import { CountAnnouncement, useCharacterCountText } from "./characterCount";

export function NoteDialog({
  note,
  updatedAt,
  finalFocus,
  onClose,
}: {
  note: MemoryEntryDto;
  updatedAt: string;
  finalFocus: () => HTMLElement | null;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const copy = useCopyText();
  const cache = useQueryClient();
  const [text, setText] = useState(note.content);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [discard, setDiscard] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const id = useId();
  const length = text.trim().length;
  const count = useCharacterCountText(length, NOTE_CONTENT_MAX_LENGTH);
  const long = length > NOTE_CONTENT_MAX_LENGTH;
  const dirty = text.trim() !== note.content.trim();
  const blocker = useBlocker({
    shouldBlockFn: () => dirty,
    enableBeforeUnload: () => dirty,
    withResolver: true,
  });
  const leaving = blocker.status === "blocked";
  const change = useMutation({
    networkMode: "always",
    gcTime: 0,
    mutationFn: async (action: "delete" | "save") => {
      try {
        if (action === "save")
          return await client.memory.updateNote({ id: note.id, content: text });
        await client.memory.delete({ id: note.id });
        return null;
      } catch (error) {
        if (error instanceof ORPCError && error.code === "MEMORY_NOT_FOUND")
          return "missing";
        throw error;
      }
    },
    onSuccess: (result, action) => {
      cache.setQueryData<MemoryListDto>(
        ["memory"],
        (data) =>
          data && {
            entries:
              result === null || result === "missing"
                ? data.entries.filter((entry) => entry.id !== note.id)
                : data.entries.map((entry) =>
                    entry.id === note.id ? result : entry,
                  ),
          },
      );
      void cache.invalidateQueries({ queryKey: ["memory"] });
      if (result === "missing" && action === "save") return;
      toast.success(
        result === "missing"
          ? t`This note was already deleted.`
          : action === "delete"
            ? t`Note deleted.`
            : t`Note saved.`,
      );
      if (leaving) blocker.proceed();
      onClose();
    },
  });
  const busy = change.isPending;
  const gone = change.data === "missing";
  const asking = discard || leaving;
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);
  function resume() {
    blocker.reset?.();
    if (confirmDelete) change.reset();
    flushSync(() => {
      setDiscard(false);
      setConfirmDelete(false);
    });
    field.current?.focus();
  }
  function close() {
    if (asking || confirmDelete) resume();
    else if (dirty) setDiscard(true);
    else onClose();
  }
  if (confirmDelete && !leaving)
    return (
      <BehaviorDialog
        confirm
        busy={busy}
        title={t`Delete this note?`}
        onClose={close}
        initialFocus={keep}
        finalFocus={finalFocus}
        footer={
          <>
            <Button
              ref={keep}
              type="button"
              variant="outline"
              disabled={busy}
              onClick={close}
            >
              <Trans>Cancel</Trans>
            </Button>
            <Button
              type="button"
              variant="destructive"
              isPending={busy}
              onClick={() => {
                change.mutate("delete");
              }}
            >
              {change.isError ? (
                <Trans>Try again</Trans>
              ) : (
                <Trans>Delete note</Trans>
              )}
            </Button>
          </>
        }
      >
        <p className="line-clamp-4 text-muted-foreground">{note.content}</p>
        <p>
          <Trans>The assistant forgets this note. It cannot be restored.</Trans>
        </p>
        {dirty ? (
          <p>
            <Trans>Your unsaved changes are lost too.</Trans>
          </p>
        ) : null}
        <div role="alert">
          {change.isError ? (
            <Problem>
              <Trans>Could not delete the note.</Trans>
            </Problem>
          ) : null}
        </div>
      </BehaviorDialog>
    );
  return (
    <BehaviorDialog
      title={t`Edit note`}
      onClose={close}
      finalFocus={finalFocus}
      busy={busy}
      footer={
        asking ? (
          <>
            <p className="me-auto" id={`${id}-discard`} role="alert">
              <Trans>Discard your changes?</Trans>
            </p>
            <Button
              ref={keep}
              type="button"
              variant="outline"
              disabled={busy}
              aria-describedby={`${id}-discard`}
              onClick={resume}
            >
              <Trans>Keep editing</Trans>
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => {
                if (leaving) blocker.proceed();
                else onClose();
              }}
            >
              <Trans>Discard</Trans>
            </Button>
          </>
        ) : gone ? (
          <>
            <Button type="button" variant="outline" onClick={close}>
              <Trans>Close</Trans>
            </Button>
            <Button type="button" onClick={() => void copy(text)}>
              <CopyIcon aria-hidden />
              <Trans>Copy text</Trans>
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="ghost"
              className="-ms-2.5 me-auto text-destructive hover:text-destructive"
              disabled={busy}
              onClick={() => {
                change.reset();
                setConfirmDelete(true);
              }}
            >
              <Trans>Delete note</Trans>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={close}
            >
              <Trans>Cancel</Trans>
            </Button>
            <Button
              type="button"
              disabled={!dirty || long || length === 0}
              focusableWhenDisabled
              isPending={busy}
              onClick={() => {
                change.mutate("save");
              }}
            >
              {change.isError ? <Trans>Try again</Trans> : <Trans>Save</Trans>}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="font-medium">
          <Trans>Note</Trans>
        </label>
        <Textarea
          ref={field}
          id={id}
          value={text}
          readOnly={busy || gone}
          aria-invalid={long || length === 0}
          aria-describedby={`${id}-count ${id}-feedback`}
          className="field-sizing-content max-h-[50dvh] min-h-28 resize-none rounded-md bg-background py-2.5 text-base/6 read-only:opacity-100 md:text-sm/6"
          onChange={(event) => {
            if (leaving) blocker.reset();
            setDiscard(false);
            setText(event.target.value);
            change.reset();
          }}
        />
        <div className="flex flex-wrap justify-between gap-x-4 text-muted-foreground">
          <span
            id={`${id}-count`}
            className={cn("tabular-nums", long && "text-destructive")}
          >
            {count}
          </span>
          <span>
            <Trans>Updated {updatedAt}</Trans>
          </span>
        </div>
        <CountAnnouncement text={count} />
      </div>
      <div role="status" id={`${id}-feedback`}>
        {gone ? (
          <Problem>
            <Trans>
              This note was deleted while you edited it, so it cannot be saved.
              Copy your text to keep it.
            </Trans>
          </Problem>
        ) : length === 0 ? (
          <Problem>
            <Trans>Enter some text, or delete the note.</Trans>
          </Problem>
        ) : change.isError ? (
          <Problem>
            <Trans>Could not save the note. Your changes are still here.</Trans>
          </Problem>
        ) : null}
      </div>
    </BehaviorDialog>
  );
}
