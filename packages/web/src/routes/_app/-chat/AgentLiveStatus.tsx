import { useLingui as useLinguiCore } from "@lingui/react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { useEffect, useMemo, useRef, useState } from "react";

import { UpdateNotice } from "@/components/layout/notice";
import type {
  AgentDetailDto,
  AgentLiveStatusDto,
} from "@/definitions/agentStatus.defn";
import { MAIN_THREAD, type ThreadRef } from "@/definitions/thread.defn";
import { useAgo } from "@/lib/useAgo";
import { useFullTime } from "@/lib/useFullTime";

import {
  holdStoppedAgents,
  type LiveStatusState,
  retryLiveStatus,
  useLiveStatus,
} from "./liveStatusStore";
import { ThreadPlace } from "./ThreadPlace";

export type AgentRow = { agent: AgentLiveStatusDto; stopped: boolean };

export function agentRows(
  { agents, stopped }: Pick<LiveStatusState, "agents" | "stopped">,
  include: (agent: AgentLiveStatusDto) => boolean = () => true,
): AgentRow[] {
  return [
    ...agents.map((agent) => ({ agent, stopped: false })),
    ...stopped.map(({ agent }) => ({ agent, stopped: true })),
  ]
    .filter((row) => include(row.agent))
    .sort((a, b) => a.agent.startedAt.getTime() - b.agent.startedAt.getTime());
}

export function useWorkingThreads(): ReadonlySet<string> {
  const { connection, agents } = useLiveStatus();
  return useMemo(
    () =>
      new Set(
        connection === "lost"
          ? []
          : agents.flatMap(({ chat }) =>
              chat === null || chat === MAIN_THREAD ? [] : [chat],
            ),
      ),
    [connection, agents],
  );
}

function WorkingRing() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="size-4 shrink-0 animate-spin text-primary [animation-duration:1.6s] motion-reduce:animate-none"
    >
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray="27 11"
      />
    </svg>
  );
}

export function ThreadMark({
  working,
  unread,
}: {
  working: boolean;
  unread: boolean;
}) {
  const { t } = useLingui();
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      {(working || unread) && (
        <span
          role="img"
          aria-label={
            working && unread
              ? t`Working, unread`
              : working
                ? t`Working`
                : t`Unread`
          }
          className="relative flex size-4 items-center justify-center"
        >
          {working && <WorkingRing />}
          {unread && (
            <span
              className={cn(
                "rounded-full bg-primary",
                working ? "absolute size-1.5" : "size-2",
              )}
            />
          )}
        </span>
      )}
    </span>
  );
}

function DetailText({ detail }: { detail: AgentDetailDto }) {
  const { t } = useLingui();
  const { i18n } = useLinguiCore();
  const { count } = detail;
  const domains = new Intl.ListFormat(i18n.locale, {
    type: "unit",
    style: "short",
  }).format(detail.domains);
  switch (detail.kind) {
    case "search":
      return <Plural value={count} one="Searching" other="Searching # times" />;
    case "fetch":
      return domains === "" ? (
        <Plural value={count} one="Reading a page" other="Reading # pages" />
      ) : (
        <Plural
          value={count}
          one={`Reading a page: ${domains}`}
          other={`Reading # pages: ${domains}`}
        />
      );
    case "browser":
      return domains === "" ? (
        <Trans>Using the browser</Trans>
      ) : (
        <Trans>Using the browser on {domains}</Trans>
      );
    case "command":
      return (
        <Plural
          value={count}
          one="Running a command"
          other="Running # commands"
        />
      );
    case "read":
      return (
        <Plural value={count} one="Reading a file" other="Reading # files" />
      );
    case "edit":
      return (
        <Plural value={count} one="Editing a file" other="Editing # files" />
      );
    case "subagent": {
      const name = detail.name ?? t`a subagent`;
      return <Trans>Asking a subagent: {name}</Trans>;
    }
    case "notes":
      return <Trans>Checking notes</Trans>;
    case "other":
      return <Trans>Working</Trans>;
  }
}

function AgentOrigin({ agent }: { agent: AgentLiveStatusDto }) {
  const started = useAgo()(agent.startedAt);
  const fullTime = useFullTime();
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs/5 text-muted-foreground">
      <ThreadPlace threadId={agent.chat} link />
      <time
        dateTime={agent.startedAt.toISOString()}
        title={fullTime(agent.startedAt)}
        className="whitespace-nowrap"
      >
        <Trans>Started {started}</Trans>
      </time>
    </p>
  );
}

function AgentStatusRow({
  row: { agent, stopped },
  overview,
}: {
  row: AgentRow;
  overview: boolean;
}) {
  const { title, step, detail, reporting } = agent;
  return (
    <li className={cn("flex gap-2.5 text-sm", overview && "py-3")}>
      <span className="flex h-5 w-4 shrink-0 items-center">
        {!stopped && <WorkingRing />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p
          className={cn(
            "font-medium wrap-anywhere",
            stopped && "text-muted-foreground",
          )}
        >
          {title}
        </p>
        <p className="flex flex-wrap gap-x-2.5 text-muted-foreground">
          {stopped ? (
            <span
              className={cn(
                step !== null && detail !== null && "max-sm:min-h-10",
              )}
            >
              <Trans>No longer working</Trans>
            </span>
          ) : reporting ? (
            <Trans>Result on its way</Trans>
          ) : (
            <>
              {step !== null && (
                <span className="min-w-0 wrap-anywhere text-foreground max-sm:basis-full">
                  {step}
                </span>
              )}
              {detail !== null ? (
                <span className="min-w-0 wrap-anywhere">
                  <DetailText detail={detail} />
                </span>
              ) : (
                step === null && <Trans>Working</Trans>
              )}
            </>
          )}
        </p>
        {overview && <AgentOrigin agent={agent} />}
      </div>
    </li>
  );
}

function AssistantRow({ overview }: { overview: boolean }) {
  return (
    <li
      className={cn(
        "flex items-center gap-2.5 text-sm",
        overview ? "py-3 font-medium" : "text-muted-foreground",
      )}
    >
      <WorkingRing />
      <Trans>Assistant is working…</Trans>
    </li>
  );
}

export function AgentStatusList({
  rows,
  assistant,
  overview = false,
}: {
  rows: readonly AgentRow[];
  assistant: boolean;
  overview?: boolean;
}) {
  const [pointerInside, setPointerInside] = useState(false);
  const [focusInside, setFocusInside] = useState(false);
  const held = pointerInside || focusInside;
  useEffect(() => (held ? holdStoppedAgents() : undefined), [held]);
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <ul
      className={cn("flex flex-col", overview ? "divide-y" : "gap-3")}
      onPointerEnter={() => {
        setPointerInside(true);
      }}
      onPointerLeave={() => {
        setPointerInside(false);
      }}
      onFocus={() => {
        setFocusInside(true);
      }}
      onBlur={() => {
        setFocusInside(false);
      }}
    >
      {assistant && overview && <AssistantRow overview />}
      {rows.map((row) => (
        <AgentStatusRow key={row.agent.id} row={row} overview={overview} />
      ))}
      {assistant && !overview && <AssistantRow overview={false} />}
    </ul>
  );
}

type RowState = "working" | "reporting" | "stopped";

function rowState({ agent, stopped }: AgentRow): RowState {
  if (stopped) return "stopped";
  return agent.reporting ? "reporting" : "working";
}

export function AgentChanges({ rows }: { rows: readonly AgentRow[] }) {
  const { t } = useLingui();
  const { connection } = useLiveStatus();
  const previous = useRef<ReadonlyMap<string, RowState> | undefined>(undefined);
  const [text, setText] = useState("");
  useEffect(() => {
    if (connection !== "live") {
      previous.current = undefined;
      return;
    }
    const before = previous.current;
    previous.current = new Map(
      rows.map((row) => [row.agent.id, rowState(row)]),
    );
    if (before === undefined) return;
    const changes = rows.flatMap((row) => {
      const { id, title } = row.agent;
      const current = rowState(row);
      if (before.get(id) === current) return [];
      switch (current) {
        case "stopped":
          return [t`No longer working: ${title}`];
        case "reporting":
          return [t`Result on its way: ${title}`];
        case "working":
          return [t`Working: ${title}`];
      }
    });
    if (changes.length > 0) setText(changes.join(". "));
  }, [rows, connection, t]);
  return (
    <p aria-live="polite" className="sr-only">
      {text}
    </p>
  );
}

export function LiveStatusLostAlert() {
  const { connection } = useLiveStatus();
  return (
    <p role="alert" className="sr-only">
      {connection === "lost" && <Trans>Not connected.</Trans>}
    </p>
  );
}

export function LiveStatusLost({
  onRetry,
  announced = true,
}: {
  onRetry?: (() => void) | undefined;
  announced?: boolean;
}) {
  const { updatedAt, retrying } = useLiveStatus();
  return (
    <UpdateNotice
      announced={announced}
      lost
      updatedAt={updatedAt}
      retrying={retrying}
      onRetry={() => {
        onRetry?.();
        retryLiveStatus();
      }}
    />
  );
}

export function ChatLiveStatus({
  chat,
  lastUserMessageAt,
  onRetry,
}: {
  chat: ThreadRef | undefined;
  lastUserMessageAt: Date | undefined;
  onRetry?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const status = useLiveStatus();
  const rows = useMemo(
    () =>
      chat === undefined
        ? []
        : agentRows(status, (agent) => agent.chat === chat),
    [status, chat],
  );
  const assistant =
    chat !== undefined &&
    status.assistantChats.includes(chat) &&
    rows.every(
      ({ agent, stopped }) =>
        stopped ||
        (lastUserMessageAt !== undefined &&
          lastUserMessageAt > agent.startedAt),
    );
  return (
    <>
      <AgentChanges rows={rows} />
      {status.connection === "lost" ? (
        <div className="[overflow-anchor:none]">
          <LiveStatusLost onRetry={onRetry} announced={false} />
        </div>
      ) : (
        (rows.length > 0 || assistant) && (
          <section
            aria-label={t`Working now`}
            className="[overflow-anchor:none]"
          >
            <AgentStatusList rows={rows} assistant={assistant} />
          </section>
        )
      )}
    </>
  );
}
