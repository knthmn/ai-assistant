import { Plural, Trans } from "@lingui/react/macro";

import { Badge } from "@/components/ui/badge";
import type { AgentStatus } from "@/definitions/message.defn";

import { useStreamState } from "./streamContext";

function isAgentBusy(status: AgentStatus): boolean {
  return status.working || status.subagents > 0;
}

function AgentStatusText({ status }: { status: AgentStatus }) {
  const { working, subagents } = status;
  if (working && subagents > 0) {
    return (
      <Plural
        value={subagents}
        one="Working · # subagent"
        other="Working · # subagents"
      />
    );
  }
  if (working) return <Trans>Working</Trans>;
  if (subagents > 0) {
    return (
      <Plural
        value={subagents}
        one="# subagent working"
        other="# subagents working"
      />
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
          {status.subagents > 0 && <span aria-hidden>{status.subagents}</span>}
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
