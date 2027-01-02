import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  type Extension,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type { Result } from "neverthrow";
import { Type } from "typebox";

import { FILES_PER_MESSAGE_MAX } from "@/definitions/attachment.defn";
import {
  MESSAGE_EDIT_WINDOW_MS,
  MESSAGE_TEXT_MAX_LENGTH,
  type MessageDto,
  type MessageLevel,
  type MessageQuoteDto,
  messageLevels,
  quoteExcerpt,
} from "@/definitions/message.defn";
import { MAIN_THREAD, type ThreadSummaryDto } from "@/definitions/thread.defn";
import { REPLY_REMINDER } from "@/server/agent/agentState";
import {
  REPLY_TOOL_NAME,
  type ReplyDetails,
  type ReplyStatus,
  replyStatuses,
} from "@/server/agent/chatWork";
import { describeDuration } from "@/server/agent/describeDuration";
import type { EnvFileError } from "@/server/agent/envFiles";
import { formatLocalTime } from "@/server/agent/formatLocalTime";
import { threadLabel } from "@/server/agent/threadLabel";
import { toolSourceId } from "@/server/agent/toolSourceId";
import { UPLOADS_VM_DIR } from "@/server/sandbox/vmPaths";
import type { MessageEditError } from "@/server/services/MessageService";
import { formatSize } from "@/server/uploads/formatSize";
import type { ImageReferenceError } from "@/server/uploads/imageReferences";

export const ASSISTANT_EXTENSION_NAME = "assistant";
const EDIT_WINDOW_TEXT = describeDuration(MESSAGE_EDIT_WINDOW_MS / 1000);
export const REPLY_TO_NOT_FOUND_TEXT =
  "replyTo names no message. Use an ID from a [message ID] tag or an add_message result.";

export type AssistantReply = {
  level: MessageLevel;
  thread: string;
  status: ReplyStatus;
  text: string;
  sourceId: string;
  files: readonly string[];
  replyTo?: string | undefined;
};

export type MessageEdit = { messageId: string; text: string };

export type ReplyError =
  | EnvFileError
  | ImageReferenceError
  | { type: "THREAD_NOT_FOUND"; data: { message: string } }
  | { type: "MESSAGE_NOT_FOUND"; data: { message: string } };

export function createAssistantExtension(deps: {
  needsReplyReminder: () => boolean;
  sendMessage: (
    reply: AssistantReply,
    env: ExecutionEnv | undefined,
    context: Context,
  ) => Promise<Result<{ id: string; closes: string[] }, ReplyError>>;
  editMessage: (
    edit: MessageEdit,
  ) => Result<{ changed: boolean }, MessageEditError>;
}): Extension {
  const addMessage = defineTool({
    name: REPLY_TOOL_NAME,
    description: `Send a chat message to the user. This is the only way the user sees your reply. You can call it several times in a run. The level changes only the notification: attention is urgent, normal is not. A message in an archived thread unarchives it. For ${EDIT_WINDOW_TEXT} after sending, you can correct its text with edit_message.`,
    parameters: Type.Object({
      level: Type.Union(messageLevels.map((level) => Type.Literal(level))),
      thread: Type.String({
        minLength: 1,
        description: `Where to send the message: "${MAIN_THREAD}" or a thread ID.`,
      }),
      status: Type.Union(
        replyStatuses.map((status) => Type.Literal(status)),
        {
          description:
            "Your own work for the chat in thread after this message. done: you have nothing left to do there now, also when only agents continue. working: you continue this work yourself in this turn. The chat shows that you are working until you send a message there with done, or your turn ends.",
        },
      ),
      text: Type.String({
        minLength: 1,
        maxLength: MESSAGE_TEXT_MAX_LENGTH,
        description:
          "Markdown with GFM tables. Write math between $$ and $$, also inline; a single $ is plain text. Show an attached image in the text with ![alt](file name). See /app/docs/features/chat.md.",
      }),
      files: Type.Optional(
        Type.Array(Type.String({ minLength: 1 }), {
          maxItems: FILES_PER_MESSAGE_MAX,
          description:
            "Paths of files on your machine to attach to the message.",
        }),
      ),
      replyTo: Type.Optional(
        Type.String({
          minLength: 1,
          description:
            "ID of a chat message to quote above this one, in any thread.",
        }),
      ),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const files = args.files ?? [];
      const result = await deps.sendMessage(
        {
          level: args.level,
          thread: args.thread,
          status: args.status,
          text: args.text,
          sourceId: await toolSourceId(api, "tool", context),
          files,
          replyTo: args.replyTo?.trim().toLowerCase(),
        },
        api.env,
        context,
      );
      if (result.isErr()) {
        return {
          output: [
            {
              type: "text",
              text: `The message was not sent. ${result.error.data.message}`,
            },
          ],
          isError: true,
        };
      }
      const details: ReplyDetails = {
        messageId: result.value.id,
        status: args.status,
        closes: result.value.closes,
      };
      return {
        details,
        output: [
          {
            type: "text",
            text:
              files.length === 0
                ? `Message ${result.value.id} sent.`
                : `Message ${result.value.id} sent with ${String(files.length)} files.`,
          },
        ],
      };
    },
  });

  const editMessage = defineTool({
    name: "edit_message",
    description: `Replace the text of a chat message that you sent, at most ${EDIT_WINDOW_TEXT} after sending it. Its files, level and thread stay the same. The user gets no new notification, and the message shows an "Edited" tag. Use it to correct a mistake; send a new message for new information.`,
    parameters: Type.Object({
      messageId: Type.String({
        minLength: 1,
        description: "ID of the message from its add_message result.",
      }),
      text: Type.String({
        minLength: 1,
        maxLength: MESSAGE_TEXT_MAX_LENGTH,
        description:
          "The new full text, with the same rules as the text of add_message.",
      }),
    }),
    replay: "safe",
    execute: (args) => {
      const messageId = args.messageId.trim().toLowerCase();
      const result = deps.editMessage({ messageId, text: args.text });
      if (result.isErr()) {
        return Promise.resolve({
          output: [
            {
              type: "text",
              text: `The message was not edited. ${editErrorText(messageId, result.error)}`,
            },
          ],
          isError: true,
        });
      }
      return Promise.resolve({
        output: [
          {
            type: "text",
            text: result.value.changed
              ? `Message ${messageId} edited.`
              : `Message ${messageId} already has this text. Nothing changed.`,
          },
        ],
      });
    },
  });

  return defineExtension({
    name: ASSISTANT_EXTENSION_NAME,
    tools: [addMessage, editMessage],
    hooks: [
      hook(GenerationTask, {
        onYield: () =>
          deps.needsReplyReminder()
            ? { kind: "continue", continue: REPLY_REMINDER }
            : undefined,
      }),
    ],
  });
}

function editErrorText(messageId: string, error: MessageEditError): string {
  switch (error.type) {
    case "MESSAGE_NOT_FOUND":
      return `No message has the ID ${messageId}. Use the ID from an add_message result.`;
    case "NOT_ASSISTANT_MESSAGE":
      return `Message ${messageId} is from the user. You can edit only your own messages.`;
    case "EDIT_WINDOW_CLOSED":
      return `Message ${messageId} was sent more than ${EDIT_WINDOW_TEXT} ago, so it can no longer be edited. Send a new message instead.`;
    case "INVALID_IMAGE_REFERENCE":
      return error.data.message;
  }
}

export function formatUserInput(
  message: MessageDto,
  thread: Pick<ThreadSummaryDto, "id" | "title"> | null,
): string {
  const quote = message.replyTo;
  const lines = [
    `[${formatLocalTime(message.createdAt)}] [thread ${threadLabel(thread)}] [message ${message.id}]${quote === null ? "" : ` [reply to ${quote.id}]`}`,
  ];
  if (quote !== null) {
    lines.push(`> ${quoteLine(quote)}`);
  }
  if (message.text !== "") {
    lines.push(message.text);
  }
  for (const file of message.files) {
    lines.push(
      `[file] ${UPLOADS_VM_DIR}/${file.id}/${file.name} (${file.mediaType}, ${formatSize(file.size)})`,
    );
  }
  return lines.join("\n");
}

function quoteLine(quote: MessageQuoteDto): string {
  if (quote.excerpt !== "" || quote.file === null) return quote.excerpt;
  return quoteExcerpt(`[file] ${quote.file.name}`);
}

export function answerText(answer: AssistantMessage): string {
  return answer.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")
    .trim();
}
