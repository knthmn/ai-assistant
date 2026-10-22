import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import {
  type MemoryEntryDto,
  type MemoryListDto,
  NOTE_CONTENT_MAX_LENGTH,
  PINNED_NOTES_MAX_LENGTH,
} from "@/definitions/memory.defn";
import type { Cradle } from "@/server/cradle";
import type { Transaction } from "@/server/database/database";
import { inOrder, searchIds } from "@/server/database/ftsQuery";
import { memoryTable } from "@/server/database/memory.schema";
import { memorySearchIndex } from "@/server/database/searchIndex";

type MemoryRow = typeof memoryTable.$inferSelect;

type InvalidMemory = { type: "INVALID_MEMORY"; data: { message: string } };
type PinnedBudgetExceeded = {
  type: "PINNED_BUDGET_EXCEEDED";
  data: { used: number; limit: number; needed: number };
};
type MemoryNotFound = { type: "MEMORY_NOT_FOUND" };

export type MemoryWriteError = InvalidMemory | PinnedBudgetExceeded;
export type MemoryUpdateError = MemoryWriteError | MemoryNotFound;

export type MemoryNoteChanges = {
  content?: string | undefined;
  pinned?: boolean | undefined;
};

export class MemoryService {
  constructor(private deps: Cradle) {}

  public list(): MemoryListDto {
    const entries = this.deps.database
      .select()
      .from(memoryTable)
      .orderBy(desc(memoryTable.pinned), desc(memoryTable.id))
      .all()
      .map(toDto);
    return {
      entries,
      pinnedLength: totalLength(
        entries.filter((entry) => entry.pinned).map((entry) => entry.content),
      ),
    };
  }

  public pinnedNotes(): MemoryEntryDto[] {
    return this.deps.database
      .select()
      .from(memoryTable)
      .where(eq(memoryTable.pinned, true))
      .orderBy(asc(memoryTable.id))
      .all()
      .map(toDto);
  }

  public addNote(input: {
    content: string;
    pinned: boolean;
  }): Result<MemoryEntryDto, MemoryWriteError> {
    const content = validateNoteContent(input.content);
    if (content.isErr()) return err(content.error);
    return this.deps.database.transaction(
      (tx): Result<MemoryEntryDto, MemoryWriteError> => {
        if (input.pinned) {
          const budget = checkPinnedBudget(tx, content.value, undefined);
          if (budget.isErr()) return err(budget.error);
        }
        const now = new Date();
        const row = tx
          .insert(memoryTable)
          .values({
            id: v7(),
            content: content.value,
            pinned: input.pinned,
            createdAt: now,
            updatedAt: now,
          })
          .returning()
          .get();
        return ok(toDto(row));
      },
    );
  }

  public updateNote(
    id: string,
    changes: MemoryNoteChanges,
  ): Result<MemoryEntryDto, MemoryUpdateError> {
    const content =
      changes.content === undefined
        ? ok(undefined)
        : validateNoteContent(changes.content);
    if (content.isErr()) return err(content.error);
    return this.deps.database.transaction(
      (tx): Result<MemoryEntryDto, MemoryUpdateError> => {
        const row = tx
          .select()
          .from(memoryTable)
          .where(eq(memoryTable.id, id))
          .get();
        if (row === undefined) return err({ type: "MEMORY_NOT_FOUND" });
        const next = {
          content: content.value ?? row.content,
          pinned: changes.pinned ?? row.pinned,
        };
        if (next.content === row.content && next.pinned === row.pinned) {
          return ok(toDto(row));
        }
        if (next.pinned) {
          const budget = checkPinnedBudget(tx, next.content, row.id);
          if (budget.isErr()) return err(budget.error);
        }
        return ok(
          toDto(
            tx
              .update(memoryTable)
              .set({ ...next, updatedAt: new Date() })
              .where(eq(memoryTable.id, row.id))
              .returning()
              .get(),
          ),
        );
      },
    );
  }

  public delete(id: string): Result<void, MemoryNotFound> {
    const deleted = this.deps.database
      .delete(memoryTable)
      .where(eq(memoryTable.id, id))
      .returning({ id: memoryTable.id })
      .get();
    return deleted === undefined
      ? err({ type: "MEMORY_NOT_FOUND" })
      : ok(undefined);
  }

  public search(input: { query: string; limit: number }): MemoryEntryDto[] {
    const { database } = this.deps;
    const ids = searchIds(database, memorySearchIndex, {
      filter: sql`1`,
      query: input.query,
      limit: input.limit,
    });
    if (ids.length === 0) return [];
    return inOrder(
      ids,
      database
        .select()
        .from(memoryTable)
        .where(inArray(memoryTable.id, ids))
        .all()
        .map(toDto),
    );
  }
}

function validateNoteContent(content: string): Result<string, InvalidMemory> {
  const trimmed = content.trim();
  if (trimmed === "") {
    return err({
      type: "INVALID_MEMORY",
      data: { message: "A note needs content." },
    });
  }
  if (trimmed.length > NOTE_CONTENT_MAX_LENGTH) {
    return err({
      type: "INVALID_MEMORY",
      data: {
        message: `A note has at most ${String(NOTE_CONTENT_MAX_LENGTH)} characters. Split it into several notes.`,
      },
    });
  }
  return ok(trimmed);
}

function checkPinnedBudget(
  tx: Transaction,
  content: string,
  replacing: string | undefined,
): Result<void, PinnedBudgetExceeded> {
  const used = totalLength(
    tx
      .select({ id: memoryTable.id, content: memoryTable.content })
      .from(memoryTable)
      .where(eq(memoryTable.pinned, true))
      .all()
      .filter((row) => row.id !== replacing)
      .map((row) => row.content),
  );
  if (used + content.length > PINNED_NOTES_MAX_LENGTH) {
    return err({
      type: "PINNED_BUDGET_EXCEEDED",
      data: {
        used,
        limit: PINNED_NOTES_MAX_LENGTH,
        needed: content.length,
      },
    });
  }
  return ok(undefined);
}

function totalLength(contents: readonly string[]): number {
  return contents.reduce((total, content) => total + content.length, 0);
}

function toDto(row: MemoryRow): MemoryEntryDto {
  return {
    id: row.id,
    content: row.content,
    pinned: row.pinned,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
