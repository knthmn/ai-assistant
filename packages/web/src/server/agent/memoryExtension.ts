import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import type { Result } from "neverthrow";

import {
  type MemoryEntryDto,
  NOTE_CONTENT_MAX_LENGTH,
} from "@/definitions/memory.defn";
import type { MessageDto } from "@/definitions/message.defn";
import { MAIN_THREAD } from "@/definitions/thread.defn";
import { formatLocalTime } from "@/server/agent/formatLocalTime";
import type {
  MemoryService,
  MemoryUpdateError,
} from "@/server/services/MemoryService";
import type { MessageService } from "@/server/services/MessageService";

const SEARCH_LIMIT_MAX = 20;
const SEARCH_LIMIT_DEFAULT = 10;
const HISTORY_TEXT_MAX_LENGTH = 1000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function createMemoryExtension(deps: {
  memory: Pick<MemoryService, "addNote" | "updateNote" | "delete" | "search">;
  message: Pick<MessageService, "search">;
}) {
  return defineExtension({
    name: "memory",
    tools: [
      defineTool({
        name: "memory_add_note",
        description:
          "Save a note in your memory. Returns its id. Search first to avoid duplicates.",
        parameters: Type.Object({
          content: Type.String({
            minLength: 1,
            maxLength: NOTE_CONTENT_MAX_LENGTH,
            description: "One fact, written so that it makes sense on its own.",
          }),
        }),
        execute: (args) =>
          Promise.resolve(
            toolResult(
              deps.memory.addNote(args.content),
              (note) => `Saved note ${note.id}.`,
            ),
          ),
      }),
      defineTool({
        name: "memory_update",
        description: "Replace the content of a note.",
        parameters: Type.Object({
          id: Type.String({ minLength: 1 }),
          content: Type.String({
            minLength: 1,
            maxLength: NOTE_CONTENT_MAX_LENGTH,
          }),
        }),
        execute: (args) =>
          Promise.resolve(
            toolResult(
              deps.memory.updateNote(args.id, args.content),
              (note) => `Updated note ${note.id}.`,
            ),
          ),
      }),
      defineTool({
        name: "memory_delete",
        description: "Delete a note from your memory.",
        parameters: Type.Object({ id: Type.String({ minLength: 1 }) }),
        execute: (args) =>
          Promise.resolve(
            toolResult(
              deps.memory.delete(args.id),
              () => `Deleted note ${args.id}.`,
            ),
          ),
      }),
      defineTool({
        name: "memory_search",
        description:
          "Search your memory notes by words. Returns the best matches first.",
        parameters: Type.Object({
          query: Type.String({
            minLength: 1,
            maxLength: 500,
            description:
              "Words to look for. A note matches when it contains any of them. Single characters are ignored when the query has longer words.",
          }),
          limit: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: SEARCH_LIMIT_MAX,
              default: SEARCH_LIMIT_DEFAULT,
            }),
          ),
        }),
        replay: "safe",
        execute: (args) => {
          const notes = deps.memory.search({
            query: args.query,
            limit: args.limit ?? SEARCH_LIMIT_DEFAULT,
          });
          return Promise.resolve(
            text(
              notes.length === 0
                ? "No notes found. Try other words."
                : notes.map(formatNote).join("\n"),
            ),
          );
        },
      }),
      defineTool({
        name: "history_search",
        description:
          "Search the messages of this chat, including old ones that are no longer in your context. Returns the best matches first.",
        parameters: Type.Object({
          query: Type.String({
            minLength: 1,
            maxLength: 500,
            description:
              "Words to look for. A message matches when it contains any of them. Single characters are ignored when the query has longer words.",
          }),
          after: Type.Optional(
            Type.String({
              pattern: DATE_PATTERN.source,
              description: "Only messages on or after this date (YYYY-MM-DD).",
            }),
          ),
          before: Type.Optional(
            Type.String({
              pattern: DATE_PATTERN.source,
              description: "Only messages before this date (YYYY-MM-DD).",
            }),
          ),
          thread: Type.Optional(
            Type.String({
              minLength: 1,
              description: `Only messages in this thread: "${MAIN_THREAD}" or a thread ID.`,
            }),
          ),
          limit: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: SEARCH_LIMIT_MAX,
              default: SEARCH_LIMIT_DEFAULT,
            }),
          ),
        }),
        replay: "safe",
        execute: (args) => {
          const after = parseDate(args.after);
          const before = parseDate(args.before);
          if (after === null || before === null) {
            return Promise.resolve(
              failure("Give dates as real calendar dates in YYYY-MM-DD."),
            );
          }
          const messages = deps.message.search({
            text: args.query,
            thread: args.thread,
            after,
            before,
            limit: args.limit ?? SEARCH_LIMIT_DEFAULT,
          });
          return Promise.resolve(
            text(
              messages.length === 0
                ? "No messages found. Try other words or dates."
                : messages.map(formatHistoryMessage).join("\n\n"),
            ),
          );
        },
      }),
    ],
  });
}

function formatNote(note: MemoryEntryDto): string {
  return `- (${note.id}) ${note.content}`;
}

function formatHistoryMessage(message: MessageDto): string {
  const body =
    message.text.length > HISTORY_TEXT_MAX_LENGTH
      ? `${message.text.slice(0, HISTORY_TEXT_MAX_LENGTH)} [cut; ${String(message.text.length)} characters in total]`
      : message.text;
  const files = message.files.map((file) => `\n[file] ${file.name}`).join("");
  return `[${formatLocalTime(message.createdAt)}] [thread ${message.threadId ?? MAIN_THREAD}] [message ${message.id}]${message.replyTo === null ? "" : ` [reply to ${message.replyTo.id}]`} ${message.author}: ${body}${files}`;
}

function parseDate(value: string | undefined): Date | undefined | null {
  if (value === undefined) return undefined;
  if (!DATE_PATTERN.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    return null;
  }
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
    ? date
    : null;
}

function text(value: string): ToolExecutionResult {
  return { output: [{ type: "text", text: value }] };
}

function failure(value: string): ToolExecutionResult {
  return { output: [{ type: "text", text: value }], isError: true };
}

function toolResult<T>(
  result: Result<T, MemoryUpdateError>,
  format: (value: T) => string,
): ToolExecutionResult {
  if (result.isOk()) return text(format(result.value));
  const error = result.error;
  switch (error.type) {
    case "MEMORY_NOT_FOUND":
      return failure(
        "No note has this id. Use memory_search to find the note.",
      );
    case "INVALID_MEMORY":
      return failure(error.data.message);
  }
}
