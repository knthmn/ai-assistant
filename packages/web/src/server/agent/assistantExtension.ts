import type { Context } from "@earendil-works/chord";
import { Type, type AssistantMessage } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  type Extension,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type { Result } from "neverthrow";

import { FILES_PER_MESSAGE_MAX } from "@/definitions/attachment.defn";
import {
  MESSAGE_TEXT_MAX_LENGTH,
  type MessageDto,
  type MessageLevel,
  messageLevels,
} from "@/definitions/message.defn";
import { MAIN_THREAD, type ThreadSummaryDto } from "@/definitions/thread.defn";
import { REPLY_REMINDER } from "@/server/agent/agentState";
import type { EnvFileError } from "@/server/agent/envFiles";
import { formatLocalTime } from "@/server/agent/formatLocalTime";
import type { ImageReferenceError } from "@/server/agent/imageReferences";
import { threadLabel } from "@/server/agent/threadLabel";
import { toolSourceId } from "@/server/agent/toolSourceId";
import { UPLOADS_VM_DIR } from "@/server/sandbox/vmPaths";
import { formatSize } from "@/server/uploads/formatSize";

export const ASSISTANT_EXTENSION_NAME = "assistant";

export type AssistantReply = {
  level: MessageLevel;
  thread: string;
  text: string;
  sourceId: string;
  files: readonly string[];
};

export type ReplyError =
  | EnvFileError
  | ImageReferenceError
  | { type: "THREAD_NOT_FOUND"; data: { message: string } };

export function createAssistantExtension(deps: {
  needsReplyReminder: () => boolean;
  sendMessage: (
    reply: AssistantReply,
    env: ExecutionEnv | undefined,
    context: Context,
  ) => Promise<Result<{ id: string }, ReplyError>>;
}): Extension {
  const addMessage = defineTool({
    name: "add_message",
    description:
      "Send a chat message to the user. This is the only way the user sees your reply. You can call it several times in a run. The level changes only the notification: attention is urgent, normal is not. A message in an archived thread unarchives it.",
    parameters: Type.Object({
      level: Type.Union(messageLevels.map((level) => Type.Literal(level))),
      thread: Type.String({
        minLength: 1,
        description: `Where to send the message: "${MAIN_THREAD}" or a thread ID.`,
      }),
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
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const files = args.files ?? [];
      const result = await deps.sendMessage(
        {
          level: args.level,
          thread: args.thread,
          text: args.text,
          sourceId: await toolSourceId(api, "tool", context),
          files,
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
      return {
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

  return defineExtension({
    name: ASSISTANT_EXTENSION_NAME,
    tools: [addMessage],
    hooks: [
      hook(GenerationTask, {
        onYield: () =>
          deps.needsReplyReminder() ? { continue: REPLY_REMINDER } : undefined,
      }),
    ],
  });
}

export function formatUserInput(
  message: MessageDto,
  thread: Pick<ThreadSummaryDto, "id" | "title"> | null,
): string {
  const lines = [
    `[${formatLocalTime(message.createdAt)}] [thread ${threadLabel(thread)}] [message ${message.id}]`,
  ];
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

export function answerText(answer: AssistantMessage): string {
  return answer.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")
    .trim();
}
