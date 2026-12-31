import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  EmptyState,
  LoadState,
  StatusMessage,
} from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import type { TimerDto } from "@/definitions/timer.defn";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import { SettingsDialog, Part, Facts } from "./SettingsDialog";
import { SettingsList, SettingsSection, SettingsRow } from "./SettingsList";
import {
  type Removal,
  RemovalStatus,
  useRemovalStatus,
} from "./settingsShared";

const timersQueryKey = ["timers"] as const;

export function TimersSection() {
  const { t } = useLingui();
  const timers = useQuery({
    queryKey: timersQueryKey,
    queryFn: () => client.timer.list(),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const removal = useRemovalStatus();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 60000);
    return () => {
      window.clearInterval(id);
    };
  }, []);
  const zone = timers.data?.[0]?.timeZone;

  return (
    <SettingsSection
      title={t`Timers`}
      extra={
        timers.data?.[0] && (
          <span className="text-sm text-muted-foreground">
            <Trans>Times in {zone}</Trans>
          </span>
        )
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
        <SettingsList
          items={timers.data}
          find={t`Find a timer`}
          text={(timer) => [timer.note, timer.cron, timer.localAt].join(" ")}
        >
          {(timer) => (
            <TimerItem
              key={timer.id}
              timer={timer}
              now={now}
              onRemoved={removal.announce}
            />
          )}
        </SettingsList>
      )}
    </SettingsSection>
  );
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
  now,
  onRemoved,
}: {
  timer: TimerDto;
  now: number;
  onRemoved: (removal: Removal) => void;
}) {
  const queryClient = useQueryClient();
  const { t, i18n } = useLingui();
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const submittingRef = useRef(false);
  const title = timer.note.split("\n", 1)[0] || timer.note;
  const cron = timer.cron;
  const nextRun = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: timer.timeZone,
  }).format(timer.nextRunAt);
  const date = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeZone: timer.timeZone,
  });
  const time = new Intl.DateTimeFormat(i18n.locale, {
    timeStyle: "short",
    timeZone: timer.timeZone,
  }).format(timer.nextRunAt);
  const day = date.format(timer.nextRunAt);
  const when =
    day === date.format(now) ? t`Today, ${time}` : t`${day}, ${time}`;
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

  const schedule = cron ? (
    <>
      <Trans>Repeats</Trans>{" "}
      <code className="text-xs wrap-anywhere">{cron}</code>
    </>
  ) : (
    <Trans>Once</Trans>
  );
  const next = (
    <time key="next" title={nextRun} dateTime={timer.nextRunAt.toISOString()}>
      {when} ({nextRunRelative})
    </time>
  );
  const created = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timer.timeZone,
  }).format(timer.createdAt);
  const failure = (
    <StatusMessage ref={feedbackRef} tone="error">
      {failed ? <Trans>Could not delete the timer. Try again.</Trans> : null}
    </StatusMessage>
  );
  const confirm = () => {
    if (!remove.isPending) setConfirming(true);
  };
  return (
    <SettingsRow
      name={title}
      onOpen={() => {
        setOpen(true);
      }}
      menuItems={[
        { label: t`Delete timer`, destructive: true, onClick: confirm },
      ]}
    >
      <span className="text-sm text-muted-foreground tabular-nums">{next}</span>
      <span className="text-sm text-muted-foreground">{schedule}</span>
      {!open && failure}
      {open && (
        <SettingsDialog
          title={t`Timer`}
          onClose={() => {
            setOpen(false);
          }}
          busy={remove.isPending}
          footer={
            <>
              <Button
                variant="ghost"
                className="me-auto text-destructive"
                isPending={remove.isPending}
                onClick={confirm}
              >
                <Trans>Delete timer</Trans>
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setOpen(false);
                }}
              >
                <Trans>Close</Trans>
              </Button>
            </>
          }
        >
          <Facts
            rows={[
              [t`Next run`, nextRun],
              [t`Time zone`, timer.timeZone],
              [t`Schedule`, schedule],
              [t`Created`, created],
            ]}
          />
          <Part title={t`Note for the assistant`}>
            <p className="whitespace-pre-wrap">{timer.note}</p>
          </Part>
          {failure}
        </SettingsDialog>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t`Delete this timer?`}
        confirmLabel={t`Delete timer`}
        onConfirm={() => void deleteTimer()}
      >
        <span className="block font-medium">{title}</span>
        {next} {timer.timeZone}. {schedule}.{" "}
        <Trans>
          The timer does not run again. The assistant is not told that you
          deleted it.
        </Trans>
      </ConfirmDialog>
    </SettingsRow>
  );
}
