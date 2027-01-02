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
  const inPhase = (reporter: TaskId, phase: string) => {
    const state = graph.tasks[String(reporter)]?.state;
    return state !== undefined && "phase" in state && state.phase === phase;
  };
  const isDelivering = (reporter: TaskId) => inPhase(reporter, "deliver");
  const isWorking = (agent: AgentRecord) =>
    conversations.has(agent.conversationId) ||
    (agent.lastReporter !== undefined && isDelivering(agent.lastReporter));
  const waiting = agents.flatMap((agent) =>
    (agent.waitingReports ?? [])
      .filter(
        ({ reporter, threadId, answered }) =>
          threadId !== null && answered !== true && inPhase(reporter, "report"),
      )
      .map(({ reporter, threadId, title, startedAt }) => ({
        id: `${agent.name}:${String(reporter)}`,
        name: agent.name,
        chat: threadId,
        title: redact(title),
        step: null,
        detail: null,
        startedAt: new Date(startedAt),
        reporting: true,
      })),
  );
  const working = await Promise.all(
    agents.filter(isWorking).map(async (agent) => {
      const status = await readCurrentStatus(
        reader,
        { ...agent, title: redact(agentTitle(agent)) },
        context,
      );
      return {
        id: agent.name,
        name: agent.name,
        chat: currentThread(agent, isDelivering),
        title: status.title,
        step: status.steps.at(-1) ?? null,
        detail: status.detail,
        startedAt: new Date(agent.workStartedAt ?? status.startedAt),
        reporting: false,
      };
    }),
  );
  return [...working, ...waiting];
}
