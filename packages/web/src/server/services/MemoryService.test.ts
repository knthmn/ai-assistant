import { afterEach, describe, expect, it } from "vite-plus/test";

import { NOTE_CONTENT_MAX_LENGTH } from "@/definitions/memory.defn";
import { useTestDependencies } from "@/server/testUtils";

describe("MemoryService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function memory() {
    return getContainer().cradle.memory;
  }

  function add(content: string) {
    return memory().addNote(content)._unsafeUnwrap();
  }

  it("adds, updates and deletes a note", () => {
    const note = add("  Likes green tea  ");
    expect(note).toMatchObject({ content: "Likes green tea" });

    const updated = memory()
      .updateNote(note.id, "Likes black tea")
      ._unsafeUnwrap();
    expect(updated).toMatchObject({ content: "Likes black tea" });

    expect(memory().delete(note.id).isOk()).toBe(true);
    expect(memory().list()).toEqual({ entries: [] });
    expect(memory().delete(note.id)._unsafeUnwrapErr()).toEqual({
      type: "MEMORY_NOT_FOUND",
    });
    expect(
      memory().updateNote(note.id, "Likes tea")._unsafeUnwrapErr(),
    ).toEqual({ type: "MEMORY_NOT_FOUND" });
  });

  it("rejects empty and long notes", () => {
    const note = add("Likes tea");
    expect(memory().addNote("  ")._unsafeUnwrapErr()).toMatchObject({
      type: "INVALID_MEMORY",
    });
    expect(
      memory()
        .addNote("x".repeat(NOTE_CONTENT_MAX_LENGTH + 1))
        ._unsafeUnwrapErr(),
    ).toMatchObject({ type: "INVALID_MEMORY" });
    expect(memory().updateNote(note.id, " ")._unsafeUnwrapErr()).toMatchObject({
      type: "INVALID_MEMORY",
    });
  });

  it("lists the newest notes first", () => {
    const old = add("old");
    const latest = add("latest");

    expect(
      memory()
        .list()
        .entries.map((entry) => entry.id),
    ).toEqual([latest.id, old.id]);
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

    memory().updateNote(tea.id, "Likes coffee")._unsafeUnwrap();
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
