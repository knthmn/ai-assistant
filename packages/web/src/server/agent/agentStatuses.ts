import type { Context } from "@earendil-works/chord/context";
import type {
  DocumentReader,
  TaskGraph,
  TaskId,
} from "@earendil-works/pi-durable";

import type { AgentLiveStatusDto } from "@/definitions/agentStatus.defn";
import {
  type AgentRecord,
  agentTitle,
  currentThread,
} from "@/server/agent/agentRegistry";
import { workingConversations } from "@/server/agent/agentState";
import { readCurrentStatus } from "@/server/agent/liveStatusExtension";

export async function readAgentStatuses(
  reader: DocumentReader,
  agents: readonly AgentRecord[],
  graph: TaskGraph,
  redact: (text: string) => string,
  context: Context,
): Promise<AgentLiveStatusDto[]> {
  const conversations = workingConversations(graph);
  const isDelivering = (reporter: TaskId) => {
    const state = graph.tasks[String(reporter)]?.state;
    return state !== undefined && "phase" in state && state.phase === "deliver";
  };
  const working = agents.filter(
    (agent) =>
      conversations.has(agent.conversationId) ||
      (agent.lastReporter !== undefined && isDelivering(agent.lastReporter)),
  );
  return Promise.all(
    working.map(async (agent) => {
      const status = await readCurrentStatus(
        reader,
        { ...agent, title: redact(agentTitle(agent)) },
        context,
      );
      return {
        name: agent.name,
        threadId: currentThread(agent, isDelivering),
        title: status.title,
        step: status.steps.at(-1) ?? null,
        detail: status.detail,
        startedAt: new Date(agent.workStartedAt ?? status.startedAt),
      };
    }),
  );
}
