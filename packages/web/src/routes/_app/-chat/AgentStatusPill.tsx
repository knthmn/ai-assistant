import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { ChevronDownIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import type { AgentStatus } from "@/definitions/message.defn";

import {
  AgentStatusList,
  useThreadAgents,
  WorkingDot,
} from "./AgentLiveStatus";
import { useStreamState } from "./streamContext";

function isAgentBusy(status: AgentStatus): boolean {
  return status.working || status.agents > 0;
}

function AgentStatusText({ status }: { status: AgentStatus }) {
  const { working, agents } = status;
  if (working && agents > 0) {
    return (
      <Plural
        value={agents}
        one="Working · # agent"
        other="Working · # agents"
      />
    );
  }
  if (working) return <Trans>Working</Trans>;
  if (agents > 0) {
    return (
      <Plural value={agents} one="# agent working" other="# agents working" />
    );
  }
  return null;
}

function StatusDetails({ status }: { status: AgentStatus }) {
  const { t } = useLingui();
  const agents = useThreadAgents(null);
  return (
    <Popover>
      <PopoverTrigger className="inline-flex min-h-6 items-center rounded-4xl focus-ring outline-none">
        <Badge variant="muted" className="md:ms-2">
          <WorkingDot />
          <AgentStatusText status={status} />
          <span className="sr-only">
            <Trans>, show details</Trans>
          </span>
          <ChevronDownIcon aria-hidden />
        </Badge>
      </PopoverTrigger>
      <PopoverPopup
        align="start"
        aria-label={t`Work in progress`}
        className="flex w-80 flex-col gap-3"
      >
        {status.working && (
          <p className="flex items-center gap-2.5 font-medium">
            <WorkingDot />
            <Trans>The assistant is working</Trans>
          </p>
        )}
        {agents.length > 0 && <AgentStatusList statuses={agents} />}
      </PopoverPopup>
    </Popover>
  );
}

export function AgentStatusPill({
  compact = false,
  live = true,
  details = false,
  assistantOnly = false,
  className,
}: {
  assistantOnly?: boolean;
  compact?: boolean;
  live?: boolean;
  details?: boolean;
  className?: string;
}) {
  const stream = useStreamState();
  const status = assistantOnly
    ? { working: stream.status.working, agents: 0 }
    : stream.status;
  const busy = isAgentBusy(status);
  const pill = !busy ? null : details ? (
    <StatusDetails status={status} />
  ) : (
    <Badge variant="muted" className={className}>
      <WorkingDot />
      {compact ? (
        <>
          {status.agents > 0 && <span aria-hidden>{status.agents}</span>}
          <span className="sr-only">
            <AgentStatusText status={status} />
          </span>
        </>
      ) : (
        <AgentStatusText status={status} />
      )}
    </Badge>
  );
  if (!live) return pill;
  if (details) {
    return (
      <div className="flex min-w-0 items-center">
        <span role="status" className="sr-only">
          {busy && <AgentStatusText status={status} />}
        </span>
        {pill}
      </div>
    );
  }
  return (
    <div role="status" className="flex min-w-0 items-center">
      {pill}
    </div>
  );
}
