import { EventPublisher, eventIterator } from "@orpc/server";
import * as z from "zod";

import {
  CHAT_STREAM_HEARTBEAT_MS,
  CHAT_STREAM_LIFETIME_MS,
  ChatEventDto,
  ChatStreamInput,
  MessageCreateInput,
  MessageDto,
  MessagePageDto,
  MessageQuery,
} from "@/definitions/message.defn";
import type { ChatSignal } from "@/server/cradle";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const STREAM_BATCH_SIZE = 100;
const CHAT_PRESENCE_GRACE_MS = 10_000;
const FILE_TOO_LARGE = {
  status: 413,
  data: z.object({ name: z.string() }),
};

export const chatRouter = {
  list: authedProcedure
    .input(MessageQuery)
    .output(MessagePageDto)
    .handler(({ context, input }) => context.cradle.message.list(input)),
  send: authedProcedure
    .errors({ FILE_TOO_LARGE })
    .input(MessageCreateInput)
    .output(MessageDto)
    .handler(async ({ context, input, errors }) => {
      const { upload, message: messages, assistant } = context.cradle;
      const files = unwrapOrThrowORPC(
        await upload.stage(
          input.files.map((file) => ({
            name: file.name,
            type: file.type,
            chunks: file.stream(),
          })),
        ),
        errors,
      );
      let message;
      try {
        message = messages.append({
          author: "user",
          level: "normal",
          text: input.text,
          clientKey: input.clientKey,
          files,
        });
      } catch (error) {
        await upload.discard(files);
        throw error;
      }
      void assistant.replyTo(message);
      return message;
    }),
  stream: authedProcedure
    .input(ChatStreamInput)
    .output(eventIterator(ChatEventDto))
    .handler(async function* ({ context, input, signal }) {
      const { chatEvents, chatPresence, message, assistant, auth } =
        context.cradle;
      const leave = chatPresence.enter();
      const openedAt = Date.now();
      let expired = false;
      const local = new EventPublisher<{ signal: ChatSignal | "heartbeat" }>();
      const live = local.subscribe("signal", { signal });
      const unsubscribe = chatEvents.subscribe("chat", (event) => {
        local.publish("signal", event);
      });
      const heartbeat = setInterval(() => {
        local.publish("signal", "heartbeat");
      }, CHAT_STREAM_HEARTBEAT_MS);
      let lastId = input.after;
      function* newMessages() {
        for (;;) {
          const batch = message.listAfter(lastId, STREAM_BATCH_SIZE);
          for (const stored of batch) {
            lastId = stored.id;
            yield { type: "message", message: stored } as const;
          }
          if (batch.length < STREAM_BATCH_SIZE) return;
        }
      }
      function status() {
        return { type: "status", working: assistant.isWorking() } as const;
      }

      try {
        yield status();
        yield* newMessages();
        for await (const event of live) {
          if (event === "heartbeat") {
            if (!auth.hasSession(context.session.token)) return;
            if (Date.now() - openedAt >= CHAT_STREAM_LIFETIME_MS) {
              expired = true;
              return;
            }
            yield status();
          } else if (event.type === "messageAdded") {
            yield* newMessages();
          } else {
            yield event;
          }
        }
      } finally {
        if (expired) {
          setTimeout(leave, CHAT_PRESENCE_GRACE_MS).unref();
        } else {
          leave();
        }
        clearInterval(heartbeat);
        unsubscribe();
        await live.return(undefined);
      }
    }),
};
