import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>
            <Trans>Timers</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          <Trans>
            Timers that the assistant set for itself. When a timer is due, the
            assistant gets its note and acts on it.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <RemovalStatus
          removal={removal.removal}
          statusRef={removal.ref}
          deleted={<Trans>Timer deleted.</Trans>}
          missing={<Trans>This timer was deleted in the meantime.</Trans>}
        />
        {timers.data === undefined ? (
          <div role="status" className="flex flex-col items-start gap-3">
            {timers.isError ? (
              <>
                <p className="text-destructive">
                  <Trans>Could not load the timers. Try again.</Trans>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  isPending={timers.isFetching}
                  onClick={() => void timers.refetch()}
                >
                  <Trans>Try again</Trans>
                </Button>
              </>
            ) : (
              <p className="text-muted-foreground">
                <Trans>Loading timers…</Trans>
              </p>
            )}
          </div>
        ) : timers.data.length === 0 ? (
          <div className="flex flex-col items-start gap-2 text-sm">
            <p className="text-muted-foreground">
              <Trans>
                There are no timers. Ask the assistant for a reminder or for
                recurring work, such as a summary every morning.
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
          <ul className="flex flex-col gap-3">
            {timers.data.map((timer) => (
              <li key={timer.id}>
                <TimerItem timer={timer} onRemoved={removal.announce} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function noteTitle(note: string): string {
  const firstLine = note.split("\n", 1)[0] ?? "";
  return firstLine.length > TITLE_MAX_LENGTH
    ? `${firstLine.slice(0, TITLE_MAX_LENGTH - 1)}…`
    : firstLine;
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
  const feedbackRef = useRef<HTMLParagraphElement>(null);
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
    <article
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      <h3 id={headingId} className="text-base font-semibold break-words">
        {title}
      </h3>
      {title === timer.note ? null : (
        <p className="text-sm break-words whitespace-pre-wrap">{timer.note}</p>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">
          <Trans>Schedule</Trans>
        </dt>
        <dd>
          {timer.kind === "once" ? (
            <Trans>Once</Trans>
          ) : (
            <Trans>
              Repeats on cron schedule{" "}
              <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs">
                {cron}
              </code>
            </Trans>
          )}
        </dd>
        <dt className="text-muted-foreground">
          <Trans>Next run</Trans>
        </dt>
        <dd>{nextRun}</dd>
        <dt className="text-muted-foreground">
          <Trans>Time zone</Trans>
        </dt>
        <dd>{timer.timeZone}</dd>
      </dl>
      <div className="flex flex-wrap gap-3">
        <ConfirmDialog
          trigger={
            <Button
              type="button"
              variant="outline"
              aria-describedby={headingId}
              isPending={remove.isPending}
            />
          }
          triggerLabel={t`Delete timer`}
          title={t`Delete the timer “${title}”?`}
          confirmLabel={t`Delete timer`}
          onConfirm={() => void deleteTimer()}
        >
          <Trans>
            The assistant is not woken by this timer again. It is not told that
            you deleted it.
          </Trans>
        </ConfirmDialog>
      </div>
      <p
        ref={feedbackRef}
        tabIndex={-1}
        role="status"
        className="text-sm text-destructive outline-none empty:hidden"
      >
        {failed ? <Trans>Could not delete the timer. Try again.</Trans> : null}
      </p>
    </article>
  );
}
