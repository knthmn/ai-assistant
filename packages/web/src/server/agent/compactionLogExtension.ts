import type { Message } from "@earendil-works/pi-ai";
import { estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import {
  CompactionTask,
  type ConversationId,
  defineExtension,
  GenerationTask,
  hook,
  LiveDoc,
  type TaskId,
} from "@earendil-works/pi-durable";
import type { Logger } from "pino";

export const COMPACTION_LOG_EXTENSION_NAME = "compaction-log";

type Pending = {
  taskId: TaskId;
  blocking: boolean;
  beforeTokens: number | undefined;
  summarizedTokens: number;
};

function estimateTokens(messages: readonly Message[]): number {
  return messages.reduce(
    (total, message) => total + estimateMessageTokens(message),
    0,
  );
}

export function createCompactionLogExtension(deps: {
  logger: Pick<Logger, "info" | "warn">;
}) {
  const requestTokens = new Map<ConversationId, number>();
  const pending = new Map<ConversationId, Pending>();

  return defineExtension({
    name: COMPACTION_LOG_EXTENSION_NAME,
    hooks: [
      hook(CompactionTask, {
        beforeCompact: async (compaction, api, context) => {
          const live = await api.snapshot(LiveDoc, api.conversationId, context);
          const statuses = live?.compactions ?? [];
          const blocking =
            statuses.find((status) => status.taskId === api.taskId)?.blocking ??
            false;
          const summarizedTokens = estimateTokens(compaction.messages);
          const fields = {
            conversationId: api.conversationId,
            taskId: api.taskId,
            reason: compaction.reason,
            blocking,
            summarizedTokens,
          };
          pending.set(api.conversationId, {
            taskId: api.taskId,
            blocking,
            beforeTokens: requestTokens.get(api.conversationId),
            summarizedTokens,
          });
          const racing =
            blocking &&
            statuses.some(
              (status) => status.taskId !== api.taskId && !status.blocking,
            );
          if (racing) {
            deps.logger.warn(
              fields,
              "A blocking compaction started while a background compaction was running",
            );
          } else {
            deps.logger.info(fields, "Compacting the agent context");
          }
          return undefined;
        },
      }),
      hook(GenerationTask, {
        beforeRequest: ({ messages }, api) => {
          const tokens = estimateTokens(messages);
          requestTokens.set(api.conversationId, tokens);
          const compaction = pending.get(api.conversationId);
          if (compaction === undefined) return undefined;
          const placed =
            compaction.blocking ||
            (compaction.beforeTokens !== undefined &&
              tokens <
                compaction.beforeTokens - compaction.summarizedTokens / 2);
          if (placed) {
            pending.delete(api.conversationId);
            deps.logger.info(
              {
                conversationId: api.conversationId,
                taskId: compaction.taskId,
                beforeTokens: compaction.blocking
                  ? undefined
                  : compaction.beforeTokens,
                summarizedTokens: compaction.summarizedTokens,
                afterTokens: tokens,
              },
              "Agent context after compaction",
            );
          } else {
            compaction.beforeTokens = Math.max(
              compaction.beforeTokens ?? 0,
              tokens,
            );
          }
          return undefined;
        },
      }),
    ],
  });
}
