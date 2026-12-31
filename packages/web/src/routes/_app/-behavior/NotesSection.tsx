import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";

import { HighlightedText } from "@/components/SearchMatches";
import type { MemoryEntryDto } from "@/definitions/memory.defn";
import { client } from "@/lib/orpc";
import { matchPattern } from "@/lib/searchTerms";

import { useMediaQuery } from "../-chat/useMediaQuery";
import { BehaviorList } from "./BehaviorList";
import { About, LoadState } from "./BehaviorState";
import { NoteDialog } from "./NoteDialog";
import { notePreview, prepareNotes } from "./notePreview";

export function NotesSection() {
  const { t, i18n } = useLingui();
  const wide = useMediaQuery("(min-width: 72rem)");
  const memory = useQuery({
    queryKey: ["memory"],
    queryFn: () => client.memory.list(),
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
    networkMode: "always",
  });
  const notes = useMemo(
    () => prepareNotes(memory.data?.entries ?? []),
    [memory.data?.entries],
  );
  const [note, setNote] = useState<MemoryEntryDto>();
  const trigger = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 60000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const relative = new Intl.RelativeTimeFormat(i18n.locale, {
    style: "narrow",
  });
  const date = new Intl.DateTimeFormat(i18n.locale, { dateStyle: "medium" });
  const full = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  function ago(updated: Date) {
    const minutes = Math.max(1, Math.round((now - updated.getTime()) / 60000));
    if (minutes < 60) return relative.format(-minutes, "minute");
    if (minutes < 1440)
      return relative.format(-Math.round(minutes / 60), "hour");
    if (minutes < 43200)
      return relative.format(-Math.round(minutes / 1440), "day");
    return date.format(updated);
  }
  return (
    <div ref={section} tabIndex={-1} className="pt-1 outline-none">
      <About>
        <Trans>
          The assistant writes these about you and searches them when it needs
          them. You can correct or delete them.
        </Trans>
      </About>
      {memory.data === undefined ? (
        <LoadState
          query={memory}
          loading={t`Loading notes…`}
          error={t`Could not load the notes.`}
        />
      ) : notes.length === 0 ? (
        <p className="border-y py-5 text-sm">
          <Trans>
            No notes yet. Tell the assistant about yourself, or ask it to
            remember something.
          </Trans>
        </p>
      ) : (
        <BehaviorList
          label={t`Notes`}
          searchLabel={t`Find a note`}
          items={notes}
          searchText={(entry) => entry.text}
          noMatches={(query) => t`No notes match “${query}”.`}
          row={(preview, query) => {
            const entry = preview.note;
            const { snippet, match } = notePreview(preview, query, wide);
            const pattern = match !== "" ? matchPattern([match]) : undefined;
            const when = ago(entry.updatedAt);
            return (
              <li key={entry.id}>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={(event) => {
                    trigger.current = event.currentTarget;
                    setNote(entry);
                  }}
                  className="flex w-full flex-col gap-1 rounded-sm py-3 text-start text-sm/6 focus-ring outline-none hover:bg-muted/50"
                >
                  <span className="line-clamp-4 wrap-anywhere md:line-clamp-3">
                    <HighlightedText
                      text={snippet}
                      highlight={
                        pattern ? { pattern, current: false } : undefined
                      }
                    />
                  </span>
                  <time
                    dateTime={entry.updatedAt.toISOString()}
                    title={full.format(entry.updatedAt)}
                    className="text-xs text-muted-foreground"
                  >
                    <Trans>Updated {when}</Trans>
                  </time>
                </button>
              </li>
            );
          }}
        />
      )}
      {note ? (
        <NoteDialog
          note={note}
          updatedAt={full.format(note.updatedAt)}
          onClose={() => {
            setNote(undefined);
          }}
          finalFocus={() =>
            trigger.current?.isConnected ? trigger.current : section.current
          }
        />
      ) : null}
    </div>
  );
}
