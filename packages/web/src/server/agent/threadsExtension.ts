import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  section,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import type { Logger } from "pino";

import {
  MAIN_THREAD,
  THREAD_TITLE_MAX_LENGTH,
  type ThreadSummaryDto,
} from "@/definitions/thread.defn";
import { formatLocalTime } from "@/server/agent/formatLocalTime";
import { PROMPT_LINE_ESCAPING } from "@/server/agent/promptText";
import type { Redactor } from "@/server/agent/redaction";
import {
  THREAD_NOT_FOUND_TEXT,
  threadLabel,
  threadLabelOf,
} from "@/server/agent/threadLabel";
import { toolSourceId } from "@/server/agent/toolSourceId";
import { DOCS_VM_DIR } from "@/server/sandbox/vmPaths";
import type { ActivityService } from "@/server/services/ActivityService";
import {
  describeTarget,
  type MoveSuggestionService,
  type SuggestError,
} from "@/server/services/MoveSuggestionService";
import type {
  MoveResult,
  ThreadError,
  ThreadService,
} from "@/server/services/ThreadService";

export const THREADS_EXTENSION_NAME = "threads";
export const THREADS_SECTION_MAX = 20;
const MOVE_MAX_MESSAGES = 100;
const LIST_MAX = 50;

const threadParameter = Type.String({
  minLength: 1,
  description: `"${MAIN_THREAD}" or a thread ID.`,
});

const messageIdsParameter = Type.Array(Type.String({ minLength: 1 }), {
  minItems: 1,
  maxItems: MOVE_MAX_MESSAGES,
  description: "IDs of the chat messages to move, from the [message ID] tags.",
});

function describeThread(thread: ThreadSummaryDto): string {
  const parts = [
    threadLabel(thread),
    `${String(thread.messageCount)} messages`,
  ];
  if (thread.lastMessageAt !== null) {
    parts.push(`last ${formatLocalTime(thread.lastMessageAt)}`);
  }
  if (thread.archivedAt !== null) parts.push("archived");
  return parts.join(", ");
}

export function describeOpenThreads(
  threads: readonly ThreadSummaryDto[],
): string {
  if (threads.length === 0) {
    return "There are no open threads. Everything is in main.";
  }
  const shown = threads
    .slice(0, THREADS_SECTION_MAX)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const lines = [
    `Open threads, oldest first. ${PROMPT_LINE_ESCAPING}`,
    ...shown.map((thread) => `- ${threadLabel(thread)}`),
  ];
  const more = threads.length - shown.length;
  if (more > 0) {
    lines.push(
      `${String(more)} more open threads with less recent activity are not shown. Find them with list_threads.`,
    );
  }
  return lines.join("\n");
}

export function createThreadsExtension(deps: {
  thread: Pick<
    ThreadService,
    "create" | "get" | "list" | "search" | "update" | "move"
  >;
  moveSuggestion: Pick<
    MoveSuggestionService,
    "suggest" | "withdraw" | "dropMoved"
  >;
  activity: Pick<ActivityService, "append">;
  redactor: Pick<Redactor, "redact">;
  logger: Logger;
}) {
  const { thread } = deps;

  function title(value: string | undefined): string | undefined {
    return value === undefined ? undefined : deps.redactor.redact(value);
  }

  function label(threadId: string | null): string {
    if (threadId === null) return MAIN_THREAD;
    const summary = thread.get(threadId);
    return summary === undefined || summary.title === ""
      ? "an untitled thread"
      : `"${summary.title}"`;
  }

  function logMove(result: MoveResult, sourceId: string) {
    deps.moveSuggestion.dropMoved(
      result.moved.map((entry) => entry.id),
      { notify: false },
    );
    if (result.moved.length === 0) return;
    const sources = [...new Set(result.moved.map((entry) => entry.from))]
      .map(label)
      .join(", ");
    const count = result.moved.length;
    const text = `Moved ${String(count)} ${count === 1 ? "message" : "messages"} from ${sources} to ${label(result.to)}.`;
    const logged = deps.activity.append({ level: "info", text, sourceId });
    if (logged.isErr()) {
      deps.logger.warn(
        { error: logged.error },
        "Could not log the message move",
      );
    }
  }

  function moveText(result: MoveResult): string {
    const count = result.moved.length;
    return count === 0
      ? "The messages were already there."
      : `Moved ${String(count)} ${count === 1 ? "message" : "messages"}.`;
  }

  return defineExtension({
    name: THREADS_EXTENSION_NAME,
    sections: [
      section("threads", () =>
        describeOpenThreads(thread.list({ archived: false })),
      ),
    ],
    tools: [
      defineTool({
        name: "create_thread",
        description: `Create a chat thread, and optionally move messages into it. Messages move whole and keep their time order. ${DOCS_VM_DIR}/features/threads.md describes threads.`,
        parameters: Type.Object({
          title: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: THREAD_TITLE_MAX_LENGTH,
              description: "A short title for the topic.",
            }),
          ),
          messageIds: Type.Optional(messageIdsParameter),
        }),
        replay: "safe",
        execute: async (args, api, context) => {
          const sourceId = await toolSourceId(api, "thread", context);
          const ids = args.messageIds ?? [];
          if (ids.length === 0) {
            const created = thread.create({
              title: title(args.title),
              sourceId,
            });
            return textResult(`Created thread ${threadLabel(created)}.`);
          }
          const result = thread.move(
            ids,
            { new: { title: title(args.title) } },
            { sourceId },
          );
          if (result.isErr()) return errorResult(errorText(result.error));
          logMove(result.value, sourceId);
          const created = result.value.to;
          const summary = created === null ? null : thread.get(created);
          return textResult(
            `Created thread ${threadLabel(summary ?? null)}. ${moveText(result.value)}`,
          );
        },
      }),
      defineTool({
        name: "move_messages",
        description: `Move chat messages to main or to another thread. Messages move whole and keep their time order. Moving into an archived thread unarchives it.`,
        parameters: Type.Object({
          messageIds: messageIdsParameter,
          thread: threadParameter,
        }),
        replay: "safe",
        execute: async (args, api, context) => {
          const result = thread.move(args.messageIds, args.thread);
          if (result.isErr()) return errorResult(errorText(result.error));
          logMove(result.value, await toolSourceId(api, "move", context));
          return textResult(moveText(result.value));
        },
      }),
      defineTool({
        name: "suggest_move",
        description: `Suggest that the user moves chat messages to a new thread or another thread. The app shows the suggestion as a banner with Move and Dismiss in the thread of the messages; it is not a chat message, so do not also mention it in a reply. The messages must all be in one thread. Each thread has at most one suggestion: a new one replaces the old one. You get a [notice] when the user selects Move or Dismiss. ${DOCS_VM_DIR}/features/threads.md describes threads.`,
        parameters: Type.Object({
          messageIds: messageIdsParameter,
          thread: Type.Optional(
            Type.String({
              minLength: 1,
              description: `The target: "${MAIN_THREAD}" or a thread ID. Leave it out to suggest a new thread with newTitle.`,
            }),
          ),
          newTitle: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: THREAD_TITLE_MAX_LENGTH,
              description: "A short title for the new thread.",
            }),
          ),
        }),
        replay: "unsafe",
        execute: (args) => {
          if ((args.thread === undefined) === (args.newTitle === undefined)) {
            return Promise.resolve(
              errorResult("Give either thread or newTitle."),
            );
          }
          const result = deps.moveSuggestion.suggest(
            args.messageIds,
            args.newTitle === undefined
              ? (args.thread ?? MAIN_THREAD)
              : { new: { title: title(args.newTitle) ?? "" } },
          );
          if (result.isErr()) {
            return Promise.resolve(errorResult(suggestErrorText(result.error)));
          }
          const { suggestion, replaced } = result.value;
          return Promise.resolve(
            textResult(
              `${replaced ? "Replaced the earlier suggestion in that thread. " : ""}The user sees a suggestion to move ${String(suggestion.messageIds.length)} messages to ${describeTarget(suggestion.target, (id) => threadLabelOf(thread, id))}.`,
            ),
          );
        },
      }),
      defineTool({
        name: "withdraw_move_suggestion",
        description:
          "Remove your move suggestion from a thread when it no longer fits. The user gets no message.",
        parameters: Type.Object({ thread: threadParameter }),
        replay: "unsafe",
        execute: (args) => {
          return Promise.resolve(
            textResult(
              deps.moveSuggestion.withdraw(args.thread)
                ? "Withdrew the suggestion."
                : "That thread has no suggestion.",
            ),
          );
        },
      }),
      defineTool({
        name: "rename_thread",
        description: "Change the title of a thread.",
        parameters: Type.Object({
          thread: Type.String({ minLength: 1, description: "A thread ID." }),
          title: Type.String({
            minLength: 1,
            maxLength: THREAD_TITLE_MAX_LENGTH,
          }),
        }),
        replay: "safe",
        execute: (args) => {
          const result = thread.update(args.thread, {
            title: title(args.title),
          });
          return Promise.resolve(
            result.isErr()
              ? errorResult(errorText(result.error))
              : textResult(`Renamed thread ${threadLabel(result.value)}.`),
          );
        },
      }),
      defineTool({
        name: "archive_thread",
        description:
          "Archive a thread to take it off the user's thread list, or unarchive it. A new message in an archived thread unarchives it.",
        parameters: Type.Object({
          thread: Type.String({ minLength: 1, description: "A thread ID." }),
          archived: Type.Boolean(),
        }),
        replay: "safe",
        execute: (args) => {
          const result = thread.update(args.thread, {
            archived: args.archived,
          });
          return Promise.resolve(
            result.isErr()
              ? errorResult(errorText(result.error))
              : textResult(
                  `${args.archived ? "Archived" : "Unarchived"} thread ${threadLabel(result.value)}.`,
                ),
          );
        },
      }),
      defineTool({
        name: "list_threads",
        description:
          "List chat threads with their ID, title, message count and last activity. Use it for archived threads and for open threads that are not in your prompt.",
        parameters: Type.Object({
          archived: Type.Optional(
            Type.Boolean({
              description: "List archived threads instead of open ones.",
            }),
          ),
          query: Type.Optional(
            Type.String({
              minLength: 1,
              description: "Find threads whose title contains this text.",
            }),
          ),
        }),
        replay: "safe",
        execute: (args) => {
          const threads =
            args.query === undefined
              ? thread.list({ archived: args.archived ?? false })
              : thread
                  .search(args.query, LIST_MAX)
                  .filter(
                    (entry) =>
                      args.archived === undefined ||
                      (entry.archivedAt !== null) === args.archived,
                  );
          return Promise.resolve(
            textResult(
              threads.length === 0
                ? "No threads found."
                : threads.slice(0, LIST_MAX).map(describeThread).join("\n"),
            ),
          );
        },
      }),
    ],
  });
}

function errorText(error: ThreadError): string {
  switch (error.type) {
    case "THREAD_NOT_FOUND":
      return THREAD_NOT_FOUND_TEXT;
    case "MESSAGE_NOT_FOUND":
      return `No messages with the IDs ${error.data.ids.join(", ")}. Nothing was moved.`;
  }
}

function suggestErrorText(error: SuggestError): string {
  switch (error.type) {
    case "MESSAGES_IN_SEVERAL_THREADS":
      return "The messages are in more than one thread. Suggest a move for the messages of one thread.";
    case "ALREADY_THERE":
      return "The messages are already in that thread.";
    default:
      return errorText(error);
  }
}

function textResult(text: string): ToolExecutionResult {
  return { output: [{ type: "text", text }] };
}

function errorResult(text: string): ToolExecutionResult {
  return { isError: true, output: [{ type: "text", text }] };
}
