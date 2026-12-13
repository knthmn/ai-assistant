import { EventPublisher, eventIterator } from "@orpc/server";
import * as z from "zod";

import { LinkPageDto, LinkQuery } from "@/definitions/link.defn";
import { MediaPageDto, MediaQuery } from "@/definitions/media.defn";
import {
  CHAT_STREAM_HEARTBEAT_MS,
  CHAT_STREAM_LIFETIME_MS,
  ChatEventDto,
  ChatStreamInput,
  ChatSummaryDto,
  MESSAGE_EDIT_WINDOW_MS,
  MessageCreateInput,
  MessageDto,
  MessagePageDto,
  MessageQuery,
  MessageSearchQuery,
  MessageSearchResultDto,
} from "@/definitions/message.defn";
import {
  MoveSuggestionDto,
  MoveSuggestionInput,
} from "@/definitions/moveSuggestion.defn";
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
const SUGGESTION_NOT_FOUND = {
  status: 404,
  message: "The suggestion does not exist",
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

export const chatRouter = {
  list: authedProcedure
    .input(MessageQuery)
    .output(MessagePageDto)
    .handler(({ context, input }) => context.cradle.message.list(input)),
  send: authedProcedure
    .errors({ FILE_TOO_LARGE, THREAD_NOT_FOUND, MESSAGE_NOT_FOUND })
    .input(MessageCreateInput)
    .output(MessageDto)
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
      context.cradle.moveSuggestion.dropMoved(
        result.moved.map((entry) => entry.id),
        { notify: true },
      );
      if (result.to !== null && !unreadBefore) {
        thread.markRead(result.to, newest);
      }
      return { threadId: result.to };
    }),
  suggestions: authedProcedure
    .output(z.array(MoveSuggestionDto))
    .handler(({ context }) => context.cradle.moveSuggestion.list()),
  acceptSuggestion: authedProcedure
    .errors({ SUGGESTION_NOT_FOUND, THREAD_NOT_FOUND, MESSAGE_NOT_FOUND })
    .input(MoveSuggestionInput)
    .output(MessageMoveResultDto)
    .handler(({ context, input, errors }) => {
      const result = unwrapOrThrowORPC(
        context.cradle.moveSuggestion
          .accept(input.id)
          .mapErr((error) =>
            error.type === "MESSAGE_NOT_FOUND"
              ? { type: "MESSAGE_NOT_FOUND" as const }
              : error,
          ),
        errors,
      );
      return { threadId: result.to };
    }),
  dismissSuggestion: authedProcedure
    .errors({ SUGGESTION_NOT_FOUND })
    .input(MoveSuggestionInput)
    .output(z.void())
    .handler(({ context, input, errors }) => {
      unwrapOrThrowORPC(
        context.cradle.moveSuggestion.dismiss(input.id),
        errors,
      );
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
      const {
        chatEvents,
        chatPresence,
        message,
        assistant,
        agentLiveStatus,
        auth,
        thread,
        moveSuggestion,
      } = context.cradle;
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
      function threads() {
        return {
          type: "threads",
          threads: thread.list({}),
          mainUnread: thread.mainUnread(),
          mainReadUpToId: thread.mainReadUpToId(),
        } as const;
      }
      function suggestions() {
        return {
          type: "suggestions",
          suggestions: moveSuggestion.list(),
        } as const;
      }
      function status() {
        return { type: "status", ...assistant.status() } as const;
      }

      try {
        yield threads();
        yield { type: "agents", agents: agentLiveStatus.list() } as const;
        yield suggestions();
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
          } else if (event.type === "suggestions") {
            yield suggestions();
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
  summary: authedProcedure
    .output(eventIterator(ChatSummaryDto))
    .handler(async function* ({ context, signal }) {
      const { chatEvents, auth, thread } = context.cradle;
      const openedAt = Date.now();
      const signals = subscribeSignals(chatEvents, signal);
      function summary(): ChatSummaryDto {
        return { unread: thread.anyUnread() };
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
            event.type !== "moved"
          ) {
            continue;
          }
          const next = summary();
          if (event === "heartbeat" || next.unread !== last.unread) {
            last = next;
            yield next;
          }
        }
      } finally {
        await signals.close();
      }
    }),
};
