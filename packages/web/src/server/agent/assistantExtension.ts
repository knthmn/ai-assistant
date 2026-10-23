import type { Context } from "@earendil-works/chord";
import { Type, type AssistantMessage } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  section,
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
import { REPLY_REMINDER } from "@/server/agent/agentState";
import type { EnvFileError } from "@/server/agent/envFiles";
import { formatLocalTime } from "@/server/agent/formatLocalTime";
import { toolSourceId } from "@/server/agent/toolSourceId";
import { formatSize } from "@/server/uploads/formatSize";

const PROMPT = [
  "You are a personal assistant. You talk with one person in one continuous chat that never resets.",
  "Each user message starts with a line that gives its local time in brackets.",
  "The user only sees what you send with the add_message tool. Text outside add_message is not shown.",
  "Reply to user messages with add_message. You can send several messages in one run.",
  "When a new user message arrives while you work, first answer it with add_message if it needs an answer, then continue your work.",
  "When the user waits for work that you expect to take about 2 minutes or more, first send one short normal message that says what you are doing. Send more updates only when the plan changes or you are blocked. Do not send such updates for background work.",
  "When you have nothing more to do, end your turn without text.",
  "Set level to attention only for time-sensitive information or a decision or blocker that needs the user now. Set it to normal for information the user can read later.",
  "Keep replies short and plain, like a chat message.",
  "To send files to the user, put their paths on your machine in the files field of add_message.",
].join("\n");

export const ASSISTANT_EXTENSION_NAME = "assistant";

export type AssistantReply = {
  level: MessageLevel;
  text: string;
  sourceId: string;
  files: readonly string[];
};

export function createAssistantExtension(deps: {
  needsReplyReminder: () => boolean;
  sendMessage: (
    reply: AssistantReply,
    env: ExecutionEnv | undefined,
    context: Context,
  ) => Promise<Result<void, EnvFileError>>;
}) {
  const addMessage = defineTool({
    name: "add_message",
    description:
      "Send a chat message to the user. Use attention only for time-sensitive information or a decision or blocker that needs the user now. Use normal for information the user can read later. This is the only way the user sees your reply. You can call it several times in a run.",
    parameters: Type.Object({
      level: Type.Union(messageLevels.map((level) => Type.Literal(level))),
      text: Type.String({ minLength: 1, maxLength: MESSAGE_TEXT_MAX_LENGTH }),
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
                ? "Message sent."
                : `Message sent with ${String(files.length)} files.`,
          },
        ],
      };
    },
  });

  return defineExtension({
    name: ASSISTANT_EXTENSION_NAME,
    sections: [section("identity", () => PROMPT, { tag: false })],
    tools: [addMessage],
    hooks: [
      hook(GenerationTask, {
        onYield: () =>
          deps.needsReplyReminder() ? { continue: REPLY_REMINDER } : undefined,
      }),
    ],
  });
}

export const UPLOADS_VM_DIR = "/uploads";

export function formatUserInput(message: MessageDto): string {
  const lines = [`[${formatLocalTime(message.createdAt)}]`];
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
