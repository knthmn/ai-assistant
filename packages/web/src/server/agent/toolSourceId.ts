import type { Context } from "@earendil-works/chord/context";
import {
  type ConversationId,
  type DocumentReader,
  ProviderDoc,
  type TaskId,
} from "@earendil-works/pi-durable";

export async function toolSourceId(
  api: DocumentReader & {
    conversationId: ConversationId;
    taskId: TaskId;
  },
  kind: string,
  context: Context,
): Promise<string> {
  const provider = await api.snapshot(ProviderDoc, api.conversationId, context);
  return `${provider?.sessionId ?? "none"}:${kind}:${String(api.taskId)}`;
}
