import type { Context } from "@earendil-works/chord";
import { Type, type AssistantMessage } from "@earendil-works/pi-ai";
import {
  type ConversationId,
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  ProviderDoc,
  section,
  type DocumentReader,
  type TaskId,
} from "@earendil-works/pi-durable";
import type { Logger } from "pino";

import { MESSAGE_TEXT_MAX_LENGTH } from "@/definitions/message.defn";
import type { MessageDto } from "@/definitions/message.defn";

const PROMPT = [
  "You are a personal assistant. You talk with one person in one continuous chat that never resets.",
  "Each user message starts with a line that gives its local time in brackets.",
  "The user only sees what you send with the add_message tool. Reply to every message with add_message.",
  "Keep replies short and plain, like a chat message.",
].join("\n");

export type AssistantReply = { text: string; sourceId: string };

export function createAssistantExtension(deps: {
  sendMessage: (reply: AssistantReply) => void;
  logger: Logger;
}) {
  const addMessage = defineTool({
    name: "add_message",
    description:
      "Send a chat message to the user. This is the only way the user sees your reply.",
    parameters: Type.Object({
      text: Type.String({ minLength: 1, maxLength: MESSAGE_TEXT_MAX_LENGTH }),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      deps.sendMessage({
        text: args.text,
        sourceId: await replySourceId(api, "tool", context),
      });
      return {
        output: [{ type: "text", text: "Message sent." }],
        control: { terminate: true },
      };
    },
  });

  return defineExtension({
    name: "assistant",
    sections: [section("identity", () => PROMPT, { tag: false })],
    tools: [addMessage],
    hooks: [
      hook(GenerationTask, {
        onYield: async (answer, api, context) => {
          const text = answerText(answer);
          if (text === "") {
            return undefined;
          }
          if (answer.stopReason !== "stop") {
            deps.logger.warn(
              { stopReason: answer.stopReason },
              "The agent answer was cut off and is not sent",
            );
            return undefined;
          }
          deps.sendMessage({
            text,
            sourceId: await replySourceId(api, "answer", context),
          });
          return undefined;
        },
      }),
    ],
  });
}

async function replySourceId(
  api: DocumentReader & {
    conversationId: ConversationId;
    taskId: TaskId;
  },
  kind: "tool" | "answer",
  context: Context,
): Promise<string> {
  const provider = await api.snapshot(ProviderDoc, api.conversationId, context);
  return `${provider?.sessionId ?? "none"}:${kind}:${String(api.taskId)}`;
}

export function formatUserInput(message: MessageDto): string {
  return `[${formatLocalTime(message.createdAt)}]\n${message.text}`;
}

function answerText(answer: AssistantMessage): string {
  return answer.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")
    .trim();
}

function formatLocalTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const offsetHours = pad(Math.floor(Math.abs(offset) / 60));
  const offsetMinutes = pad(Math.abs(offset) % 60);

  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())} ${sign}${offsetHours}:${offsetMinutes}`;
}
