import {
  type ConversationId,
  defineDoc,
  type EntryId,
  type TaskId,
} from "@earendil-works/pi-durable";

import type { ModelTier } from "@/definitions/models.defn";

export type AgentRecord = {
  name: string;
  conversationId: ConversationId;
  tier?: ModelTier;
  oneOff?: boolean;
  firstTask?: string;
  lastSentAt?: number;
  activeTask?: TaskId;
  reportedAnswers: EntryId[];
  threadId?: string | null;
  title?: string | null;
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
