import { MAIN_THREAD, type ThreadSummaryDto } from "@/definitions/thread.defn";
import { asPromptLine } from "@/server/agent/promptText";
import type { ThreadService } from "@/server/services/ThreadService";

export const THREAD_NOT_FOUND_TEXT = `The thread does not exist. Use "${MAIN_THREAD}" or an ID from list_threads.`;

export function threadLabelOf(
  thread: Pick<ThreadService, "get">,
  threadId: string | null,
): string {
  return threadLabel(threadId === null ? null : (thread.get(threadId) ?? null));
}

export function threadLabel(
  thread: Pick<ThreadSummaryDto, "id" | "title"> | null,
): string {
  if (thread === null) return MAIN_THREAD;
  return thread.title === ""
    ? `${thread.id} (untitled)`
    : `${thread.id} ${JSON.stringify(asPromptLine(thread.title))}`;
}
