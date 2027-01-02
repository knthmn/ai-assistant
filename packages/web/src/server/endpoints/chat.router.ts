import { isDeepStrictEqual } from "node:util";

import { EventPublisher, eventIterator } from "@orpc/server";
import * as z from "zod";

import { LinkPageDto, LinkQuery } from "@/definitions/link.defn";
import { MediaPageDto, MediaQuery } from "@/definitions/media.defn";
import {
  CHAT_STREAM_HEARTBEAT_MS,
  CHAT_STREAM_LIFETIME_MS,
  ChatChangeEventDto,
  ChatChangesInput,
  ChatEventDto,
  ChatStreamInput,
  ChatSummaryDto,
  MESSAGE_EDIT_WINDOW_MS,
  MessageCreateInput,
  MessageDeliveryQuery,
  MessageSendDto,
  MessageDto,
  MessageHistoryPageDto,
  MessageHistoryQuery,
  MessagePageDto,
  MessageQuery,
  MessageSearchQuery,
  MessageSearchResultDto,
} from "@/definitions/message.defn";
import {
  MAIN_THREAD,
  MessageLocateInput,
  MessageLocationDto,
  MessageMoveInput,
  MessageMoveResultDto,
  ThreadGetInput,
  ThreadListInput,
  ThreadReadInput,
  ThreadSummaryDto,
  ThreadUpdateInput,
} from "@/definitions/thread.defn";
import type { ChatSignal, Cradle } from "@/server/cradle";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const STREAM_BATCH_SIZE = 100;
const RECENTLY_READ_LIMIT = 50;
const RECENTLY_EDITED_LIMIT = 50;
const CHAT_PRESENCE_GRACE_MS = 10_000;
const FILE_TOO_LARGE = {
  status: 413,
  data: z.object({ name: z.string() }),
};
const THREAD_NOT_FOUND = { status: 404, message: "The thread does not exist" };
const MESSAGE_NOT_FOUND = {
  status: 404,
  message: "The message does not exist",
};
const ATTACHMENT_NOT_FOUND = {
  status: 404,
  message: "The file does not exist",
};

function subscribeSignals(
  chatEvents: Cradle["chatEvents"],
  signal: AbortSignal | undefined,
) {
  const local = new EventPublisher<{ signal: ChatSignal | "heartbeat" }>();
  const live = local.subscribe("signal", { signal });
  const unsubscribe = chatEvents.subscribe("chat", (event) => {
    local.publish("signal", event);
  });
  const heartbeat = setInterval(() => {
    local.publish("signal", "heartbeat");
  }, CHAT_STREAM_HEARTBEAT_MS);
  return {
    live,
    async close() {
      clearInterval(heartbeat);
      unsubscribe();
      await live.return(undefined);
    },
  };
}

function threadsEvent({ thread }: Pick<Cradle, "thread">) {
  return {
    type: "threads",
    threads: thread.list({}),
    mainUnread: thread.mainUnread(),
    mainReadUpToId: thread.mainReadUpToId(),
  } as const;
}

function statusEvent({ assistant }: Pick<Cradle, "assistant">) {
  return { type: "status", ...assistant.status() } as const;
}

export const chatRouter = {
  list: authedProcedure
    .input(MessageQuery)
    .output(MessagePageDto)
    .handler(({ context, input }) => context.cradle.message.list(input)),
  history: authedProcedure
    .input(MessageHistoryQuery)
    .output(MessageHistoryPageDto)
    .handler(({ context, input }) => context.cradle.message.history(input)),
  delivery: authedProcedure
    .input(MessageDeliveryQuery)
    .output(MessageDto.nullable())
    .handler(
      ({ context, input }) =>
        context.cradle.message.findByClientKey(input.clientKey) ?? null,
    ),
  send: authedProcedure
    .errors({ FILE_TOO_LARGE, THREAD_NOT_FOUND, MESSAGE_NOT_FOUND })
    .input(MessageCreateInput)
    .output(MessageSendDto)
    .handler(async ({ context, input, errors }) => {
      const { upload, message: messages, assistant, thread } = context.cradle;
      if (
        typeof input.thread === "string" &&
        input.thread !== MAIN_THREAD &&
        !thread.exists(input.thread)
      ) {
        throw errors.THREAD_NOT_FOUND();
      }
      if (input.replyTo !== undefined && !messages.exists(input.replyTo)) {
        throw errors.MESSAGE_NOT_FOUND();
      }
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
          thread: input.thread,
          text: input.text,
          clientKey: input.clientKey,
          replyToId: input.replyTo,
          files,
        });
      } catch (error) {
        await upload.discard(files);
        throw error;
      }
      void assistant.replyTo(message);
      if (files.length > 0 && files[0]?.id !== message.files[0]?.id) {
        return { ...message, filesReplayed: true as const };
      }
      return message;
    }),
  threads: authedProcedure
    .input(ThreadListInput)
    .output(z.array(ThreadSummaryDto))
    .handler(({ context, input }) => context.cradle.thread.list(input)),
  thread: authedProcedure
    .errors({ THREAD_NOT_FOUND })
    .input(ThreadGetInput)
    .output(ThreadSummaryDto)
    .handler(({ context, input, errors }) => {
      const summary = context.cradle.thread.get(input.id);
      if (summary === undefined) throw errors.THREAD_NOT_FOUND();
      return summary;
    }),
  updateThread: authedProcedure
    .errors({ THREAD_NOT_FOUND })
    .input(ThreadUpdateInput)
    .output(ThreadSummaryDto)
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(
        context.cradle.thread.update(input.id, {
          title: input.title,
          archived: input.archived,
        }),
        errors,
      ),
    ),
  markThreadRead: authedProcedure
    .errors({ THREAD_NOT_FOUND })
    .input(ThreadReadInput)
    .output(z.void())
    .handler(({ context, input, errors }) => {
      unwrapOrThrowORPC(
        context.cradle.thread.markRead(input.id, input.upToId),
        errors,
      );
    }),
  moveMessage: authedProcedure
    .errors({ THREAD_NOT_FOUND, MESSAGE_NOT_FOUND })
    .input(MessageMoveInput)
    .output(MessageMoveResultDto)
    .handler(({ context, input, errors }) => {
      const { thread } = context.cradle;
      const newest = input.messageIds.reduce((a, b) => (b > a ? b : a));
      const unreadBefore =
        typeof input.to === "string" &&
        input.to !== MAIN_THREAD &&
        thread.get(input.to)?.unread === true;
      const result = unwrapOrThrowORPC(
        thread
          .move(input.messageIds, input.to)
          .mapErr((error) =>
            error.type === "MESSAGE_NOT_FOUND"
              ? { type: "MESSAGE_NOT_FOUND" as const }
              : error,
          ),
        errors,
      );
      if (result.to !== null && !unreadBefore) {
        thread.markRead(result.to, newest);
      }
      return { threadId: result.to };
    }),
  locate: authedProcedure
    .input(MessageLocateInput)
    .output(MessageLocationDto)
    .handler(({ context, input }) => {
      const location = context.cradle.thread.locate(input.messageId);
      return location === undefined
        ? { found: false, threadId: null }
        : { found: true, threadId: location.threadId };
    }),
  search: authedProcedure
    .input(MessageSearchQuery)
    .output(MessageSearchResultDto)
    .handler(({ context, input }) =>
      context.cradle.message.findInThread(input),
    ),
  media: authedProcedure
    .errors({ ATTACHMENT_NOT_FOUND })
    .input(MediaQuery)
    .output(MediaPageDto)
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(context.cradle.media.list(input), errors),
    ),
  links: authedProcedure
    .input(LinkQuery)
    .output(LinkPageDto)
    .handler(({ context, input }) => context.cradle.link.list(input)),
  stream: authedProcedure
    .input(ChatStreamInput)
    .output(eventIterator(ChatEventDto))
    .handler(async function* ({ context, input, signal }) {
      const { chatEvents, chatPresence, message, auth } = context.cradle;
      const leave = chatPresence.enter();
      const openedAt = Date.now();
      let expired = false;
      const signals = subscribeSignals(chatEvents, signal);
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
      const threads = () => threadsEvent(context.cradle);
      const status = () => statusEvent(context.cradle);

      try {
        yield threads();
        yield status();
        yield* newMessages();
        for (const edited of message.recentlyEdited(
          new Date(Date.now() - MESSAGE_EDIT_WINDOW_MS),
          RECENTLY_EDITED_LIMIT,
        )) {
          yield { type: "updated", message: edited } as const;
        }
        const read = message.recentlyRead(RECENTLY_READ_LIMIT);
        if (read.length > 0) yield { type: "read", messages: read } as const;
        for await (const event of signals.live) {
          if (event === "heartbeat") {
            if (!auth.hasSession(context.session.token)) return;
            if (Date.now() - openedAt >= CHAT_STREAM_LIFETIME_MS) {
              expired = true;
              return;
            }
            yield status();
          } else if (event.type === "messageAdded") {
            yield* newMessages();
          } else if (event.type === "threads") {
            yield threads();
          } else if (event.type === "status") {
            yield status();
          } else if (event.type === "updated") {
            yield* newMessages();
            const [updated] = message.listByIds([event.messageId]);
            if (updated !== undefined) {
              yield { type: "updated", message: updated } as const;
            }
          } else if (event.type === "moved") {
            yield* newMessages();
            yield {
              type: "moved",
              messages: message.listByIds(event.messageIds),
              from: event.from,
              to: event.to,
            } as const;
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
        await signals.close();
      }
    }),
  changes: authedProcedure
    .input(ChatChangesInput)
    .output(eventIterator(ChatChangeEventDto))
    .handler(async function* ({ context, input, signal }) {
      const { chatEvents, chatPresence, message, auth } = context.cradle;
      if (input.since > message.revision()) {
        yield { type: "reset" } as const;
        return;
      }
      const leave = chatPresence.enter();
      const openedAt = Date.now();
      let expired = false;
      const signals = subscribeSignals(chatEvents, signal);
      let since = input.since;
      function* changes() {
        for (;;) {
          const batch = message.changesAfter(since, STREAM_BATCH_SIZE);
          if (batch.revision === since) return;
          since = batch.revision;
          yield { type: "messages", ...batch } as const;
        }
      }

      try {
        yield threadsEvent(context.cradle);
        yield statusEvent(context.cradle);
        yield* changes();
        for await (const event of signals.live) {
          if (event === "heartbeat") {
            if (!auth.hasSession(context.session.token)) return;
            if (Date.now() - openedAt >= CHAT_STREAM_LIFETIME_MS) {
              expired = true;
              return;
            }
          }
          yield* changes();
          if (event === "heartbeat" || event.type === "status") {
            yield statusEvent(context.cradle);
          } else if (event.type === "threads") {
            yield threadsEvent(context.cradle);
          } else if (event.type === "replyFailed") {
            yield event;
          }
        }
      } finally {
        if (expired) {
          setTimeout(leave, CHAT_PRESENCE_GRACE_MS).unref();
        } else {
          leave();
        }
        await signals.close();
      }
    }),
  summary: authedProcedure
    .output(eventIterator(ChatSummaryDto))
    .handler(async function* ({ context, signal }) {
      const { chatEvents, auth, thread, assistant } = context.cradle;
      const openedAt = Date.now();
      const signals = subscribeSignals(chatEvents, signal);
      function summary() {
        return {
          mainUnread: thread.mainUnread(),
          threads: thread.list({}),
          status: assistant.status(),
        };
      }
      let last = summary();
      try {
        yield last;
        for await (const event of signals.live) {
          if (event === "heartbeat") {
            if (!auth.hasSession(context.session.token)) return;
            if (Date.now() - openedAt >= CHAT_STREAM_LIFETIME_MS) return;
          } else if (
            event.type !== "messageAdded" &&
            event.type !== "threads" &&
            event.type !== "status" &&
            event.type !== "moved"
          ) {
            continue;
          }
          const next = summary();
          const changed = !isDeepStrictEqual(next, last);
          last = next;
          if (changed) yield next;
          else if (event === "heartbeat") {
            yield { mainUnread: next.mainUnread, status: next.status };
          }
        }
      } finally {
        await signals.close();
      }
    }),
};
