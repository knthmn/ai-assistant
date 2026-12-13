import { Plural, Trans } from "@lingui/react/macro";

import { Badge } from "@/components/ui/badge";
import type { AgentStatus } from "@/definitions/message.defn";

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

export function AgentStatusPill({
  compact = false,
  live = true,
  className,
}: {
  compact?: boolean;
  live?: boolean;
  className?: string;
}) {
  const { status } = useStreamState();
  const busy = isAgentBusy(status);
  const pill = busy ? (
    <Badge variant="muted" className={className}>
      <span
        aria-hidden
        className="size-2 rounded-full bg-success motion-safe:animate-pulse"
      />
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
  ) : null;
  if (!live) return pill;
  return (
    <div role="status" className="flex min-w-0 items-center">
      {pill}
    </div>
  );
}
