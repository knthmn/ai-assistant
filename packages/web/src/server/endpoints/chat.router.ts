import { EventPublisher, eventIterator } from "@orpc/server";

import {
  CHAT_STREAM_HEARTBEAT_MS,
  ChatEventDto,
  ChatStreamInput,
  MessageCreateInput,
  MessageDto,
  MessagePageDto,
  MessageQuery,
} from "@/definitions/message.defn";
import type { ChatSignal } from "@/server/cradle";
import { authedProcedure } from "@/server/endpoints/procedure";

const STREAM_BATCH_SIZE = 100;

export const chatRouter = {
  list: authedProcedure
    .input(MessageQuery)
    .output(MessagePageDto)
    .handler(({ context, input }) => context.cradle.message.list(input)),
  send: authedProcedure
    .input(MessageCreateInput)
    .output(MessageDto)
    .handler(({ context, input }) => {
      const message = context.cradle.message.append({
        author: "user",
        text: input.text,
        clientKey: input.clientKey,
      });
      void context.cradle.assistant.replyTo(message);
      return message;
    }),
  stream: authedProcedure
    .input(ChatStreamInput)
    .output(eventIterator(ChatEventDto))
    .handler(async function* ({ context, input, signal }) {
      const { chatEvents, message, assistant, auth } = context.cradle;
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
            yield status();
          } else if (event.type === "messageAdded") {
            yield* newMessages();
          } else {
            yield event;
          }
        }
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
        await live.return(undefined);
      }
    }),
};
