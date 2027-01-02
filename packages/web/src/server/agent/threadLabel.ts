import {
  MAIN_THREAD,
  type ThreadRef,
  type ThreadSummaryDto,
} from "@/definitions/thread.defn";
import { asPromptLine } from "@/server/agent/promptText";

export const THREAD_NOT_FOUND_TEXT = `The thread does not exist. Use "${MAIN_THREAD}" or an ID from list_threads.`;

export const NO_THREAD = "none";
export const WORK_THREAD_DESCRIPTION = `The ID of the thread with the user message that this work is used to respond to, or "${NO_THREAD}".`;
export const WORK_THREAD_NOT_FOUND_TEXT = `The thread does not exist. Use an ID from list_threads or "${NO_THREAD}".`;

export function parseWorkThread(
  value: string,
  exists: (id: string) => boolean,
): string | null | undefined {
  if (value === NO_THREAD) return null;
  const id = value.toLowerCase();
  return exists(id) ? id : undefined;
}

export const AGENT_THREAD_DESCRIPTION = `Where the user message is that this work answers: "${MAIN_THREAD}" or a thread ID. Keep it for follow-up work after the agent's report. Use "${NO_THREAD}" only for work that no user message asked for, such as scheduled work.`;
export const AGENT_THREAD_NOT_FOUND_TEXT = `The thread does not exist. Use "${MAIN_THREAD}", an ID from list_threads or "${NO_THREAD}".`;

export function parseAgentThread(
  value: string,
  exists: (id: string) => boolean,
): ThreadRef | null | undefined {
  return value.toLowerCase() === MAIN_THREAD
    ? MAIN_THREAD
    : parseWorkThread(value, exists);
}

export function threadLabel(
  thread: Pick<ThreadSummaryDto, "id" | "title"> | null,
): string {
  if (thread === null) return MAIN_THREAD;
  return thread.title === ""
    ? `${thread.id} (untitled)`
    : `${thread.id} ${JSON.stringify(asPromptLine(thread.title))}`;
}
