import { eq } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import type {
  MoveSuggestionDto,
  MoveSuggestionTargetDto,
} from "@/definitions/moveSuggestion.defn";
import {
  normalizeThreadTitle,
  type ThreadRef,
  threadIdOf,
  threadRefOf,
} from "@/definitions/thread.defn";
import { asPromptLine } from "@/server/agent/promptText";
import { redactErrorForLog } from "@/server/agent/redaction";
import { threadLabelOf } from "@/server/agent/threadLabel";
import type { Cradle } from "@/server/cradle";
import { moveSuggestionTable } from "@/server/database/moveSuggestion.schema";
import type { MoveResult, ThreadError } from "@/server/services/ThreadService";

export const MOVE_SUGGESTION_KIND = "thread.suggestion";

export type MoveSuggestionTarget = ThreadRef | { new: { title: string } };

export type SuggestError =
  | ThreadError
  | { type: "MESSAGES_IN_SEVERAL_THREADS" }
  | { type: "ALREADY_THERE" };

type SuggestionNotFound = { type: "SUGGESTION_NOT_FOUND" };
export type AcceptError = SuggestionNotFound | ThreadError;

type Row = typeof moveSuggestionTable.$inferSelect;

export class MoveSuggestionService {
  constructor(
    private deps: Pick<
      Cradle,
      "database" | "thread" | "chatEvents" | "agent" | "logger" | "redactor"
    >,
  ) {}

  public list(): MoveSuggestionDto[] {
    return this.deps.database
      .select()
      .from(moveSuggestionTable)
      .all()
      .map(toDto);
  }

  public suggest(
    messageIds: readonly string[],
    target: MoveSuggestionTarget,
  ): Result<
    { suggestion: MoveSuggestionDto; replaced: boolean },
    SuggestError
  > {
    const ids = [...new Set(messageIds)].sort();
    const threads = new Set<string | null>();
    const missing: string[] = [];
    for (const id of ids) {
      const location = this.deps.thread.locate(id);
      if (location === undefined) missing.push(id);
      else threads.add(location.threadId);
    }
    if (missing.length > 0) {
      return err({ type: "MESSAGE_NOT_FOUND", data: { ids: missing } });
    }
    const [source = null] = threads;
    if (threads.size > 1) return err({ type: "MESSAGES_IN_SEVERAL_THREADS" });
    let targetThread: string | null = null;
    let newTitle = "";
    if (typeof target === "object") {
      newTitle = normalizeThreadTitle(target.new.title);
    } else {
      targetThread = threadIdOf(target);
      if (targetThread !== null && !this.deps.thread.exists(targetThread)) {
        return err({ type: "THREAD_NOT_FOUND" });
      }
      if (targetThread === source) return err({ type: "ALREADY_THERE" });
    }
    const thread = threadRefOf(source);
    const values = {
      id: v7(),
      thread,
      messageIds: ids,
      target: typeof target === "object" ? null : threadRefOf(targetThread),
      newTitle,
      createdAt: new Date(),
    };
    const replaced = this.deps.database.transaction((tx) => {
      const deleted = tx
        .delete(moveSuggestionTable)
        .where(eq(moveSuggestionTable.thread, thread))
        .returning({ id: moveSuggestionTable.id })
        .all();
      tx.insert(moveSuggestionTable).values(values).run();
      return deleted.length > 0;
    });
    this.#publish();
    return ok({ suggestion: toDto(values), replaced });
  }

  public withdraw(thread: ThreadRef): boolean {
    const deleted = this.deps.database
      .delete(moveSuggestionTable)
      .where(eq(moveSuggestionTable.thread, thread))
      .returning({ id: moveSuggestionTable.id })
      .all();
    if (deleted.length > 0) this.#publish();
    return deleted.length > 0;
  }

  public accept(id: string): Result<MoveResult, AcceptError> {
    const row = this.#take(id);
    if (row === undefined) return err({ type: "SUGGESTION_NOT_FOUND" });
    const suggestion = toDto(row);
    const target =
      suggestion.target.kind === "thread"
        ? threadIdOf(suggestion.target.thread)
        : null;
    const unreadBefore =
      target !== null && this.deps.thread.get(target)?.unread === true;
    const moved = this.deps.thread.move(
      suggestion.messageIds,
      suggestion.target.kind === "new"
        ? { new: { title: suggestion.target.title } }
        : suggestion.target.thread,
    );
    if (moved.isOk()) {
      this.dropMoved(
        moved.value.moved.map((entry) => entry.id),
        { notify: false },
      );
      const newest = suggestion.messageIds.at(-1);
      if (moved.value.to !== null && !unreadBefore && newest !== undefined) {
        this.deps.thread.markRead(moved.value.to, newest);
      }
    }
    if (moved.isErr()) {
      this.#notify(
        suggestion,
        "failed",
        `${noticeHead(suggestion, this.#label)} The user selected Move, but the move failed, so the suggestion was removed.`,
      );
      return err(moved.error);
    }
    const count = moved.value.moved.length;
    this.#notify(
      suggestion,
      "accepted",
      `[notice] The user accepted your move suggestion. ${String(count)} ${count === 1 ? "message" : "messages"} moved from ${this.#label(threadIdOf(suggestion.thread))} to ${this.#label(moved.value.to)}. The topic continues there: change the thread of its agents with the agent tool's thread action. Do not send a message about the move.`,
    );
    return ok(moved.value);
  }

  public dismiss(id: string): Result<void, SuggestionNotFound> {
    const row = this.#take(id);
    if (row === undefined) return err({ type: "SUGGESTION_NOT_FOUND" });
    const suggestion = toDto(row);
    this.#notify(
      suggestion,
      "dismissed",
      `${noticeHead(suggestion, this.#label)} The user dismissed it. Do not send a message about it.`,
    );
    return ok(undefined);
  }

  public dropMoved(
    messageIds: readonly string[],
    options: { notify: boolean },
  ): void {
    if (messageIds.length === 0) return;
    const moved = new Set(messageIds);
    const affected = this.deps.database
      .select()
      .from(moveSuggestionTable)
      .all()
      .filter((row) => row.messageIds.some((id) => moved.has(id)));
    for (const row of affected) {
      const taken = this.#take(row.id);
      if (taken === undefined || !options.notify) continue;
      const suggestion = toDto(taken);
      this.#notify(
        suggestion,
        "dropped",
        `${noticeHead(suggestion, this.#label)} The user moved some of its messages by hand, so the suggestion was removed. No reply is needed.`,
      );
    }
  }

  #take(id: string): Row | undefined {
    const row = this.deps.database
      .delete(moveSuggestionTable)
      .where(eq(moveSuggestionTable.id, id))
      .returning()
      .get();
    if (row !== undefined) this.#publish();
    return row;
  }

  #label = (threadId: string | null): string =>
    threadLabelOf(this.deps.thread, threadId);

  #notify(suggestion: MoveSuggestionDto, outcome: string, text: string) {
    this.deps.agent
      .enqueue({
        type: "input",
        content: this.deps.redactor.redact(text),
        requestId: `move-suggestion:${suggestion.id}:${outcome}`,
        whenBusy: "followUp",
        entry: {
          kind: MOVE_SUGGESTION_KIND,
          data: { suggestionId: suggestion.id, outcome },
        },
      })
      .catch((error: unknown) => {
        this.deps.logger.error(
          { err: redactErrorForLog(this.deps.redactor, error) },
          "Could not tell the assistant about the move suggestion",
        );
      });
  }

  #publish() {
    this.deps.chatEvents.publish("chat", { type: "suggestions" });
  }
}

function toDto(row: Row): MoveSuggestionDto {
  const target: MoveSuggestionTargetDto =
    row.target === null
      ? { kind: "new", title: row.newTitle }
      : { kind: "thread", thread: row.target };
  return {
    id: row.id,
    thread: row.thread,
    messageIds: row.messageIds,
    target,
    createdAt: row.createdAt,
  };
}

export function describeTarget(
  target: MoveSuggestionTargetDto,
  label: (threadId: string | null) => string,
): string {
  return target.kind === "new"
    ? `a new thread ${JSON.stringify(asPromptLine(target.title))}`
    : label(threadIdOf(target.thread));
}

function noticeHead(
  suggestion: MoveSuggestionDto,
  label: (threadId: string | null) => string,
): string {
  const count = suggestion.messageIds.length;
  return `[notice] Your suggestion to move ${String(count)} ${count === 1 ? "message" : "messages"} (${suggestion.messageIds.join(", ")}) from ${label(threadIdOf(suggestion.thread))} to ${describeTarget(suggestion.target, label)} is closed.`;
}
