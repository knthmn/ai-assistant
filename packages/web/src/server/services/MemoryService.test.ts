import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  NOTE_CONTENT_MAX_LENGTH,
  PINNED_NOTES_MAX_LENGTH,
} from "@/definitions/memory.defn";
import { useTestDependencies } from "@/server/testUtils";

describe("MemoryService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function memory() {
    return getContainer().cradle.memory;
  }

  function add(content: string, pinned = false) {
    return memory().addNote({ content, pinned })._unsafeUnwrap();
  }

  it("adds, updates and deletes a note", () => {
    const note = add("  Likes green tea  ");
    expect(note).toMatchObject({
      content: "Likes green tea",
      pinned: false,
    });

    const updated = memory()
      .updateNote(note.id, { content: "Likes black tea", pinned: true })
      ._unsafeUnwrap();
    expect(updated).toMatchObject({ content: "Likes black tea", pinned: true });
    expect(
      memory()
        .pinnedNotes()
        .map((entry) => entry.id),
    ).toEqual([note.id]);

    expect(memory().delete(note.id).isOk()).toBe(true);
    expect(memory().list()).toEqual({ entries: [], pinnedLength: 0 });
    expect(memory().delete(note.id)._unsafeUnwrapErr()).toEqual({
      type: "MEMORY_NOT_FOUND",
    });
    expect(
      memory().updateNote(note.id, { pinned: false })._unsafeUnwrapErr(),
    ).toEqual({ type: "MEMORY_NOT_FOUND" });
  });

  it("rejects empty and long notes", () => {
    expect(
      memory().addNote({ content: "  ", pinned: false })._unsafeUnwrapErr(),
    ).toMatchObject({ type: "INVALID_MEMORY" });
    expect(
      memory()
        .addNote({
          content: "x".repeat(NOTE_CONTENT_MAX_LENGTH + 1),
          pinned: false,
        })
        ._unsafeUnwrapErr(),
    ).toMatchObject({ type: "INVALID_MEMORY" });
  });

  it("limits the total length of pinned notes", () => {
    const quarter = "x".repeat(PINNED_NOTES_MAX_LENGTH / 4);
    const [first, second] = [0, 1, 2, 3].map(() => add(quarter, true));
    if (first === undefined || second === undefined)
      throw new Error("no notes");

    expect(
      memory()
        .addNote({ content: "one more", pinned: true })
        ._unsafeUnwrapErr(),
    ).toEqual({
      type: "PINNED_BUDGET_EXCEEDED",
      data: {
        used: PINNED_NOTES_MAX_LENGTH,
        limit: PINNED_NOTES_MAX_LENGTH,
        needed: 8,
      },
    });
    const extra = add("one more");
    expect(
      memory().updateNote(extra.id, { pinned: true })._unsafeUnwrapErr(),
    ).toMatchObject({ type: "PINNED_BUDGET_EXCEEDED" });
    expect(
      memory()
        .updateNote(first.id, { content: `${quarter}y` })
        ._unsafeUnwrapErr(),
    ).toMatchObject({ type: "PINNED_BUDGET_EXCEEDED" });

    memory().updateNote(first.id, { content: "short" })._unsafeUnwrap();
    memory().updateNote(extra.id, { pinned: true })._unsafeUnwrap();
    expect(memory().list().pinnedLength).toBe(quarter.length * 3 + 5 + 8);

    memory().updateNote(second.id, { pinned: false })._unsafeUnwrap();
    expect(memory().list().pinnedLength).toBe(quarter.length * 2 + 5 + 8);
  });

  it("lists pinned notes first, then the newest", () => {
    const old = add("old");
    const pinned = add("pinned", true);
    const latest = add("latest");

    expect(
      memory()
        .list()
        .entries.map((entry) => entry.id),
    ).toEqual([pinned.id, latest.id, old.id]);
  });

  it("finds notes by any word and keeps the index in sync", () => {
    const tea = add("Likes green tea in the morning");
    const dentist = add("Dentist is Unit A in Room B");
    add("Works at a bakery");

    expect(
      memory()
        .search({ query: "tea dentist", limit: 10 })
        .map((entry) => entry.id)
        .sort(),
    ).toEqual([tea.id, dentist.id].sort());

    memory().updateNote(tea.id, { content: "Likes coffee" })._unsafeUnwrap();
    expect(memory().search({ query: "green", limit: 10 })).toEqual([]);
    expect(
      memory()
        .search({ query: "coffee", limit: 10 })
        .map((entry) => entry.id),
    ).toEqual([tea.id]);

    memory().delete(dentist.id)._unsafeUnwrap();
    expect(memory().search({ query: "Unit", limit: 10 })).toEqual([]);
  });

  it("finds Japanese notes and short words", () => {
    const note = add("歯医者の模型は白色です");

    expect(
      memory()
        .search({ query: "歯医者", limit: 10 })
        .map((entry) => entry.id),
    ).toEqual([note.id]);
    expect(
      memory()
        .search({ query: "模型", limit: 10 })
        .map((entry) => entry.id),
    ).toEqual([note.id]);
    expect(memory().search({ query: "%", limit: 10 })).toEqual([]);
  });

  it("ranks notes that match more words first", () => {
    const both = add("Tea with the dentist on Friday");
    for (let index = 0; index < 3; index++) add(`Tea note ${String(index)}`);

    expect(
      memory()
        .search({ query: "tea dentist", limit: 1 })
        .map((entry) => entry.id),
    ).toEqual([both.id]);
  });

  it("combines indexed words with two-character words", () => {
    const name = add("模型の部品番号は 090");
    const dentist = add("Dentist on Friday");

    expect(
      memory()
        .search({ query: "模型 dentist", limit: 10 })
        .map((entry) => entry.id),
    ).toEqual([dentist.id, name.id]);
  });

  it("limits the results", () => {
    for (let index = 0; index < 5; index++) add(`Fact number ${String(index)}`);

    expect(memory().search({ query: "number", limit: 3 })).toHaveLength(3);
    expect(memory().search({ query: "Fa", limit: 2 })).toHaveLength(2);
  });
});
