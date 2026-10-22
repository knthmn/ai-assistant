import { call } from "@orpc/server";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { PINNED_NOTES_MAX_LENGTH } from "@/definitions/memory.defn";
import type { Cradle } from "@/server/cradle";
import { memoryRouter } from "@/server/endpoints/memory.router";
import { useTestDependencies } from "@/server/testUtils";

describe("memoryRouter", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function context(cradle: Cradle = getContainer().cradle) {
    return { context: { headers: signedInHeaders(), cradle } };
  }

  function add(content: string, pinned = false) {
    return getContainer()
      .cradle.memory.addNote({ content, pinned })
      ._unsafeUnwrap();
  }

  it("lists, updates and deletes notes", async () => {
    const note = add("Likes tea");

    const updated = await call(
      memoryRouter.updateNote,
      { id: note.id, content: "Likes coffee", pinned: true },
      context(),
    );
    const list = await call(memoryRouter.list, undefined, context());
    await call(memoryRouter.delete, { id: note.id }, context());

    expect(updated).toMatchObject({ content: "Likes coffee", pinned: true });
    expect(list).toEqual({ entries: [updated], pinnedLength: 12 });
    expect(await call(memoryRouter.list, undefined, context())).toEqual({
      entries: [],
      pinnedLength: 0,
    });
  });

  it("maps service errors", async () => {
    const note = add("x".repeat(PINNED_NOTES_MAX_LENGTH / 2), true);
    add("y".repeat(PINNED_NOTES_MAX_LENGTH / 2), true);
    const other = add("Likes tea");

    await expect(
      call(memoryRouter.delete, { id: "missing" }, context()),
    ).rejects.toMatchObject({ code: "MEMORY_NOT_FOUND", status: 404 });
    await expect(
      call(memoryRouter.updateNote, { id: note.id, content: " " }, context()),
    ).rejects.toMatchObject({ code: "INVALID_MEMORY", status: 400 });
    await expect(
      call(memoryRouter.updateNote, { id: other.id, pinned: true }, context()),
    ).rejects.toMatchObject({
      code: "PINNED_BUDGET_EXCEEDED",
      status: 409,
      data: { used: PINNED_NOTES_MAX_LENGTH, limit: PINNED_NOTES_MAX_LENGTH },
    });
  });

  it("strips undeclared service fields from output", async () => {
    const cradle = {
      ...getContainer().cradle,
      memory: {
        list: () => ({
          entries: [
            {
              id: "1",
              content: "c",
              pinned: false,
              createdAt: new Date(),
              updatedAt: new Date(),
              internal: "must-not-leak",
            },
          ],
          pinnedLength: 0,
        }),
      },
    } as unknown as Cradle;

    const list = await call(memoryRouter.list, undefined, context(cradle));

    expect(JSON.stringify(list)).not.toContain("must-not-leak");
  });

  it("rejects signed-out access", async () => {
    await expect(
      call(memoryRouter.list, undefined, {
        context: { headers: new Headers(), cradle: getContainer().cradle },
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
  });
});
