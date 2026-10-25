import { desc, eq, inArray, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import {
  type MemoryEntryDto,
  type MemoryListDto,
  NOTE_CONTENT_MAX_LENGTH,
} from "@/definitions/memory.defn";
import type { Cradle } from "@/server/cradle";
import { inOrder, searchIds } from "@/server/database/ftsQuery";
import { memoryTable } from "@/server/database/memory.schema";
import { memorySearchIndex } from "@/server/database/searchIndex";

type MemoryRow = typeof memoryTable.$inferSelect;

type InvalidMemory = { type: "INVALID_MEMORY"; data: { message: string } };
type MemoryNotFound = { type: "MEMORY_NOT_FOUND" };

export type MemoryUpdateError = InvalidMemory | MemoryNotFound;

export class MemoryService {
  constructor(private deps: Cradle) {}

  public list(): MemoryListDto {
    return {
      entries: this.deps.database
        .select()
        .from(memoryTable)
        .orderBy(desc(memoryTable.id))
        .all()
        .map(toDto),
    };
  }

  public addNote(content: string): Result<MemoryEntryDto, InvalidMemory> {
    const valid = validateNoteContent(content);
    if (valid.isErr()) return err(valid.error);
    const now = new Date();
    const row = this.deps.database
      .insert(memoryTable)
      .values({
        id: v7(),
        content: valid.value,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    return ok(toDto(row));
  }

  public updateNote(
    id: string,
    content: string,
  ): Result<MemoryEntryDto, MemoryUpdateError> {
    const valid = validateNoteContent(content);
    if (valid.isErr()) return err(valid.error);
    return this.deps.database.transaction(
      (tx): Result<MemoryEntryDto, MemoryUpdateError> => {
        const row = tx
          .select()
          .from(memoryTable)
          .where(eq(memoryTable.id, id))
          .get();
        if (row === undefined) return err({ type: "MEMORY_NOT_FOUND" });
        if (valid.value === row.content) return ok(toDto(row));
        return ok(
          toDto(
            tx
              .update(memoryTable)
              .set({ content: valid.value, updatedAt: new Date() })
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

function toDto(row: MemoryRow): MemoryEntryDto {
  return {
    id: row.id,
    content: row.content,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
