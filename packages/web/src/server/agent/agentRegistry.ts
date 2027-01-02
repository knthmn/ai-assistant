import {
  type ConversationId,
  defineDoc,
  type EntryId,
  type TaskId,
} from "@earendil-works/pi-durable";

import type { ModelTier } from "@/definitions/models.defn";
import type { ThreadRef } from "@/definitions/thread.defn";

export type WaitingReport = {
  reporter: TaskId;
  threadId: ThreadRef | null;
  title: string;
  startedAt: number;
  answered?: boolean;
};

export type AgentRecord = {
  name: string;
  conversationId: ConversationId;
  tier?: ModelTier;
  oneOff?: boolean;
  firstTask?: string;
  title?: string;
  threadId?: ThreadRef | null;
  threadUntil?: TaskId;
  lastSentAt?: number;
  workStartedAt?: number;
  activeTask?: TaskId;
  lastReporter?: TaskId;
  interruptedBy?: TaskId;
  cancelledThrough?: TaskId;
  waitingReports?: WaitingReport[];
  unreported?: { answer: EntryId } | { failure: string };
  reportedAnswers: EntryId[];
};

export const AgentsDoc = defineDoc<{ agents: AgentRecord[] }>({
  kind: "agent.registry",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  checkpointWhen: () => false,
  initial: () => ({ agents: [] }),
});

export function agentTitle(agent: AgentRecord): string {
  return agent.title ?? agent.firstTask ?? agent.name;
}

export function currentThread(
  agent: AgentRecord,
  isDelivering: (reporter: TaskId) => boolean,
): ThreadRef | null {
  if (agent.threadUntil !== undefined && !isDelivering(agent.threadUntil)) {
    return null;
  }
  return agent.threadId ?? null;
}
