import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClockIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  ItemCard,
  ItemMenu,
  useItemMenu,
  ItemTitle,
} from "@/components/layout/item";
import { ItemList, PageSection } from "@/components/layout/section";
import {
  EmptyState,
  LoadState,
  StatusMessage,
} from "@/components/layout/status";
import { Badge } from "@/components/ui/badge";
import { MenuItem } from "@/components/ui/menu";
import type { TimerDto } from "@/definitions/timer.defn";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import {
  type Removal,
  RemovalStatus,
  useRemovalStatus,
} from "./settingsShared";

const timersQueryKey = ["timers"] as const;
const TITLE_MAX_LENGTH = 80;

export function TimersSection() {
  const timers = useQuery({
    queryKey: timersQueryKey,
    queryFn: () => client.timer.list(),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const removal = useRemovalStatus();

  return (
    <PageSection
      title={<Trans>Timers</Trans>}
      description={
        <Trans>
          Timers that the assistant set for itself. When a timer is due, the
          assistant gets its note and acts on it.
        </Trans>
      }
    >
      <RemovalStatus
        removal={removal.removal}
        statusRef={removal.ref}
        deleted={<Trans>Timer deleted.</Trans>}
        missing={<Trans>This timer was deleted in the meantime.</Trans>}
      />
      {timers.data === undefined ? (
        <LoadState
          failed={timers.isError}
          retrying={timers.isFetching}
          onRetry={() => void timers.refetch()}
          loading={<Trans>Loading timers…</Trans>}
          error={<Trans>Could not load the timers. Try again.</Trans>}
        />
      ) : timers.data.length === 0 ? (
        <EmptyState>
          <Trans>
            There are no timers. Ask the assistant for a reminder or for
            recurring work, such as a summary every morning.
          </Trans>
        </EmptyState>
      ) : (
        <ItemList>
          {timers.data.map((timer) => (
            <li key={timer.id}>
              <TimerItem timer={timer} onRemoved={removal.announce} />
            </li>
          ))}
        </ItemList>
      )}
    </PageSection>
  );
}

function noteTitle(note: string): string {
  const firstLine = note.split("\n", 1)[0] ?? "";
  return firstLine.length > TITLE_MAX_LENGTH
    ? `${firstLine.slice(0, TITLE_MAX_LENGTH - 1)}…`
    : firstLine;
}

const relativeUnits: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 60 * 60],
  ["month", 30 * 24 * 60 * 60],
  ["week", 7 * 24 * 60 * 60],
  ["day", 24 * 60 * 60],
  ["hour", 60 * 60],
  ["minute", 60],
];

function formatRelative(target: Date, now: number, locale: string): string {
  const seconds = (target.getTime() - now) / 1000;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "always" });
  for (const [unit, size] of relativeUnits) {
    if (Math.abs(seconds) >= size) {
      return format.format(Math.round(seconds / size), unit);
    }
  }
  return format.format(Math.round(seconds / 60), "minute");
}

function TimerItem({
  timer,
  onRemoved,
}: {
  timer: TimerDto;
  onRemoved: (removal: Removal) => void;
}) {
  const queryClient = useQueryClient();
  const { t, i18n } = useLingui();
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [now] = useState(() => Date.now());
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const menu = useItemMenu();
  const submittingRef = useRef(false);
  const id = useId();
  const headingId = `${id}-heading`;
  const title = noteTitle(timer.note);
  const cron = timer.cron;
  const nextRun = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: timer.timeZone,
  }).format(timer.nextRunAt);
  const nextRunRelative = formatRelative(timer.nextRunAt, now, i18n.locale);
  const remove = useMutation({
    mutationFn: () => client.timer.delete({ id: timer.id }),
    gcTime: 0,
  });

  async function deleteTimer() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setFailed(false);
    try {
      await remove.mutateAsync();
      await queryClient.invalidateQueries({
        queryKey: timersQueryKey,
        exact: true,
      });
      onRemoved("deleted");
    } catch (error) {
      if (error instanceof ORPCError && error.code === "TIMER_NOT_FOUND") {
        await queryClient.invalidateQueries({
          queryKey: timersQueryKey,
          exact: true,
        });
        onRemoved("missing");
        return;
      }
      flushSync(() => {
        setFailed(true);
      });
      feedbackRef.current?.focus();
    } finally {
      remove.reset();
      submittingRef.current = false;
    }
  }

  return (
    <ItemCard labelledBy={headingId} className="gap-3">
      <ItemTitle
        id={headingId}
        menu={
          <>
            <ItemMenu label={t`Actions for ${title}`} control={menu}>
              <MenuItem
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => {
                  menu.focusOnClose("none");
                  setConfirming(true);
                }}
              >
                <Trans>Delete timer</Trans>
              </MenuItem>
            </ItemMenu>
            <ConfirmDialog
              open={confirming}
              onOpenChange={setConfirming}
              finalFocus={menu.triggerRef}
              title={t`Delete the timer “${title}”?`}
              confirmLabel={t`Delete timer`}
              onConfirm={() => void deleteTimer()}
            >
              <Trans>
                The assistant is not woken by this timer again. It is not told
                that you deleted it.
              </Trans>
            </ConfirmDialog>
          </>
        }
      >
        {title}
      </ItemTitle>
      <p className="flex items-start gap-2 text-sm">
        <CalendarClockIcon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <span className="flex flex-wrap gap-x-2">
          <span className="font-medium">
            <Trans>Next run {nextRunRelative}</Trans>
          </span>
          <time
            dateTime={timer.nextRunAt.toISOString()}
            className="text-muted-foreground"
          >
            {nextRun}
          </time>
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {timer.kind === "once" ? (
          <Badge variant="muted">
            <Trans>Once</Trans>
          </Badge>
        ) : (
          <>
            <Badge variant="muted">
              <Trans>Repeats</Trans>
            </Badge>
            <Badge variant="code" render={<code />}>
              {cron}
            </Badge>
          </>
        )}
        <span className="text-xs text-muted-foreground">{timer.timeZone}</span>
      </div>
      {title === timer.note ? null : (
        <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">
          {timer.note}
        </p>
      )}
      <StatusMessage ref={feedbackRef} tone="error">
        {failed ? <Trans>Could not delete the timer. Try again.</Trans> : null}
      </StatusMessage>
    </ItemCard>
  );
}
