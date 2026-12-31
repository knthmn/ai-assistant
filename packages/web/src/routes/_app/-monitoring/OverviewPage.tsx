import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { type ReactNode, useId, useMemo, useRef, useState } from "react";

import {
  RetryNotice,
  returnFocusOnRemoval,
  UpdateNotice,
  useUpdateTime,
} from "@/components/layout/notice";
import { Button } from "@/components/ui/button";
import { ACTIVITY_OVERVIEW_LIMIT } from "@/definitions/activity.defn";
import { client } from "@/lib/orpc";
import { useAgo } from "@/lib/useAgo";

import {
  AgentChanges,
  type AgentRow,
  agentRows,
  AgentStatusList,
  LiveStatusLost,
} from "../-chat/AgentLiveStatus";
import { retryLiveStatus, useLiveStatus } from "../-chat/liveStatusStore";
import { useActivityConnection } from "./activityConnection";
import { EntriesLoad, EntryList } from "./ActivityEntries";
import { rangeStart } from "./activityRange";
import { activityUpdate } from "./activityUpdate";
import { activityQueryKey } from "./useActivityStream";
import { useEntryDialog } from "./useEntryDialog";

const AGENTS_SHOWN = 5;
const AGENTS_MAX = AGENTS_SHOWN + 1;

const linkClass =
  "inline-flex items-center rounded-sm text-sm text-primary underline underline-offset-4 focus-ring outline-none pointer-coarse:min-h-11";

export function OverviewPage() {
  const { t } = useLingui();
  const ago = useAgo();
  const updateTime = useUpdateTime();
  const page = useRef<HTMLDivElement>(null);
  const connection = useActivityConnection();
  const live = useLiveStatus();
  const overview = useQuery({
    queryKey: [...activityQueryKey, "overview"],
    queryFn: () =>
      client.activity.overview({ problemsSince: rangeStart("7d") }),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const { data } = overview;
  const { openEntry, dialog } = useEntryDialog({
    entries: data === undefined ? undefined : [...data.problems, ...data.work],
    fallbackFocus: () => page.current,
  });
  const update = activityUpdate(overview, connection);
  const total = data === undefined ? 0 : data.failures + data.warnings;

  function retry() {
    connection.reconnect();
    void overview.refetch();
  }

  const noticeShown =
    update.failed || (update.lost && live.connection !== "lost");
  const time =
    update.stale && update.updatedAt !== undefined
      ? updateTime(update.updatedAt)
      : undefined;

  return (
    <div data-focus-scope className="flex flex-col gap-9 pb-4">
      <OverviewSection title={<Trans>Now</Trans>}>
        <div
          ref={page}
          data-focus-fallback
          tabIndex={-1}
          className="flex min-h-15 flex-col justify-center border-y text-sm outline-none"
        >
          <Now onRetry={retry} />
        </div>
      </OverviewSection>
      <OverviewSection
        title={<Trans>Warnings and failures, last 7 days</Trans>}
        action={
          total > ACTIVITY_OVERVIEW_LIMIT && (
            <Link
              to="/monitoring/activity"
              search={{ level: "warning", range: "7d" }}
              className={cn(linkClass, "shrink-0")}
            >
              <Trans>Show all {total}</Trans>
            </Link>
          )
        }
      >
        {data === undefined ? (
          <EntriesLoad
            failed={update.unavailable}
            retrying={update.retrying}
            onRetry={retry}
            error={<Trans>Could not load the warnings and failures.</Trans>}
          />
        ) : (
          <>
            {noticeShown && (
              <div className="pb-2">
                <UpdateNotice {...update} onRetry={retry} />
              </div>
            )}
            {total === 0 ? (
              <p className="border-y py-4 text-sm">
                {time === undefined ? (
                  <Trans>
                    No warnings or failures were logged in the last 7 days.
                  </Trans>
                ) : (
                  <Trans>
                    No warnings or failures were logged in the last 7 days, as
                    of {time}.
                  </Trans>
                )}
              </p>
            ) : (
              <>
                <p className="pb-2 text-sm">
                  {data.failures === 0 ? (
                    <Trans>
                      No failures and{" "}
                      <Plural
                        value={data.warnings}
                        one="# warning"
                        other="# warnings"
                      />
                    </Trans>
                  ) : (
                    <Trans>
                      <Link
                        to="/monitoring/activity"
                        search={{ level: "failure", range: "7d" }}
                        className={linkClass}
                      >
                        <Plural
                          value={data.failures}
                          one="# failure"
                          other="# failures"
                        />
                      </Link>{" "}
                      and{" "}
                      <Plural
                        value={data.warnings}
                        one="# warning"
                        other="# warnings"
                      />
                    </Trans>
                  )}
                </p>
                <EntryList
                  label={t`Warnings and failures`}
                  entries={data.problems}
                  time={ago}
                  onOpen={openEntry}
                />
              </>
            )}
          </>
        )}
      </OverviewSection>
      <OverviewSection
        title={<Trans>Latest work</Trans>}
        action={
          data !== undefined &&
          (data.work.length > 0 || total > 0) && (
            <Link
              to="/monitoring/activity"
              className={cn(linkClass, "shrink-0")}
            >
              <Trans>Show all activity</Trans>
            </Link>
          )
        }
      >
        {data === undefined ? (
          <EntriesLoad
            failed={update.unavailable}
            retrying={update.retrying}
            onRetry={retry}
            error={<Trans>Could not load the latest work.</Trans>}
          />
        ) : (
          <>
            {noticeShown && (
              <div className="pb-2">
                <UpdateNotice {...update} onRetry={retry} announced={false} />
              </div>
            )}
            {data.work.length === 0 ? (
              <p className="border-y py-4 text-sm">
                {time === undefined ? (
                  <Trans>No completed work was logged yet.</Trans>
                ) : (
                  <Trans>No completed work was logged, as of {time}.</Trans>
                )}
              </p>
            ) : (
              <EntryList
                label={t`Latest work`}
                entries={data.work}
                time={ago}
                onOpen={openEntry}
              />
            )}
          </>
        )}
      </OverviewSection>
      {dialog}
    </div>
  );
}

function OverviewSection({
  title,
  action,
  children,
}: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col">
      <div className="flex min-h-9 items-center justify-between gap-3 pb-2">
        <h2 id={headingId} className="text-base font-semibold">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Now({ onRetry }: { onRetry: () => void }) {
  const { t } = useLingui();
  const status = useLiveStatus();
  const rows = useMemo(() => agentRows(status), [status]);

  return (
    <>
      <AgentChanges rows={rows} />
      {status.connection === "connecting" ? (
        <span
          role="status"
          aria-label={t`Checking whether the assistant is working`}
          className="block h-3 w-56 rounded-sm bg-muted"
        />
      ) : status.connection === "lost" ? (
        status.updatedAt === undefined ? (
          <RetryNotice
            tone="error"
            retrying={status.retrying}
            onRetry={() => {
              onRetry();
              retryLiveStatus();
            }}
          >
            <Trans>Could not check whether the assistant is working.</Trans>
          </RetryNotice>
        ) : (
          <LiveStatusLost onRetry={onRetry} />
        )
      ) : rows.length === 0 && !status.working ? (
        <p>
          <Trans>The assistant is not working on anything.</Trans>
        </p>
      ) : (
        <NowAgents rows={rows} assistant={status.working} />
      )}
    </>
  );
}

function NowAgents({
  rows,
  assistant,
}: {
  rows: readonly AgentRow[];
  assistant: boolean;
}) {
  const [all, setAll] = useState(false);
  const [focusInside, setFocusInside] = useState(false);
  const current = rows.filter(
    ({ agent, stopped }) => !agent.reporting && !stopped,
  );
  const short = current.length <= AGENTS_MAX;
  const [wasShort, setWasShort] = useState(short);
  if (short !== wasShort) {
    setWasShort(short);
    if (!short && focusInside) setAll(true);
  }
  const hidden = new Set(all || short ? [] : current.slice(AGENTS_SHOWN));
  const more = hidden.size;

  return (
    <div
      onFocus={() => {
        setFocusInside(true);
      }}
      onBlur={() => {
        setFocusInside(false);
      }}
    >
      <AgentStatusList
        rows={rows.filter((row) => !hidden.has(row))}
        assistant={assistant}
        overview
      />
      {!short && (
        <div ref={returnFocusOnRemoval} className="border-t py-2">
          <Button
            type="button"
            variant="ghost"
            className="-ms-2.5 pointer-coarse:h-11"
            aria-expanded={all}
            onClick={() => {
              setAll(!all);
            }}
          >
            {all ? <Trans>Show fewer</Trans> : <Trans>Show {more} more</Trans>}
          </Button>
        </div>
      )}
    </div>
  );
}
