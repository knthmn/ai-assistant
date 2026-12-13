import { useLingui as useLinguiCore } from "@lingui/react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { LoaderCircleIcon } from "lucide-react";

import {
  AGENT_STEPS_SHOWN,
  type AgentDetailDto,
  type AgentLiveStatusDto,
} from "@/definitions/agentStatus.defn";

import { useStreamState } from "./streamContext";

const EARLIER_STEPS_SHOWN = AGENT_STEPS_SHOWN - 1;

export function WorkingDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-2 shrink-0 rounded-full bg-success motion-safe:animate-pulse",
        className,
      )}
    />
  );
}

export function WorkingIcon({ className }: { className?: string }) {
  return (
    <LoaderCircleIcon
      aria-hidden
      className={cn(
        "size-3.5 shrink-0 text-success motion-safe:animate-spin",
        className,
      )}
    />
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

function CurrentLine({ status }: { status: AgentLiveStatusDto }) {
  const step = status.steps.at(-1);
  const detail =
    status.detail === null ? null : <DetailText detail={status.detail} />;
  if (step === undefined) {
    return (
      <span className="text-muted-foreground">
        {detail ?? <Trans>Starting</Trans>}
      </span>
    );
  }
  if (detail === null) return <span>{step}</span>;
  return (
    <Trans>
      {step}
      <span className="text-muted-foreground"> · {detail}</span>
    </Trans>
  );
}

export function AgentStatusBlock({
  status,
  compact = false,
}: {
  status: AgentLiveStatusDto;
  compact?: boolean;
}) {
  const earlier = compact
    ? []
    : status.steps.slice(0, -1).slice(-EARLIER_STEPS_SHOWN);
  return (
    <li className="flex gap-2.5 text-sm">
      <WorkingDot className="mt-1.5" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium break-words">{status.title}</span>
        {earlier.map((step, index) => (
          <span
            key={`${String(index)}-${step}`}
            className="break-words text-muted-foreground"
          >
            {step}
          </span>
        ))}
        <span className="break-words">
          <CurrentLine status={status} />
        </span>
      </div>
    </li>
  );
}

export function AgentStatusList({
  statuses,
  className,
}: {
  statuses: readonly AgentLiveStatusDto[];
  className?: string;
}) {
  const compact = statuses.length > 1;
  return (
    <ul className={cn("flex flex-col gap-3", className)}>
      {statuses.map((status) => (
        <AgentStatusBlock key={status.name} status={status} compact={compact} />
      ))}
    </ul>
  );
}

export function useThreadAgents(threadId: string | null) {
  const { agents } = useStreamState();
  return agents.filter((agent) => agent.threadId === threadId);
}

function announcement(statuses: readonly AgentLiveStatusDto[]): string {
  return statuses
    .map((status) => {
      const step = status.steps.at(-1);
      return step === undefined ? status.title : `${status.title}: ${step}`;
    })
    .join(". ");
}

export function ThreadLiveStatus({ threadId }: { threadId: string }) {
  const { t } = useLingui();
  const statuses = useThreadAgents(threadId);
  return (
    <>
      <div aria-live="polite" className="sr-only">
        {announcement(statuses)}
      </div>
      {statuses.length > 0 && (
        <section
          aria-label={t`Agents working in this thread`}
          className="self-start rounded-xl border bg-card px-4 py-3 [overflow-anchor:none]"
        >
          <AgentStatusList statuses={statuses} />
        </section>
      )}
    </>
  );
}
