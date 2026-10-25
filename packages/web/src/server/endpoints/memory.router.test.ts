import { call } from "@orpc/server";
import { afterEach, describe, expect, it } from "vite-plus/test";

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

  function add(content: string) {
    return getContainer().cradle.memory.addNote(content)._unsafeUnwrap();
  }

  it("lists, updates and deletes notes", async () => {
    const note = add("Likes tea");

    const updated = await call(
      memoryRouter.updateNote,
      { id: note.id, content: "Likes coffee" },
      context(),
    );
    const list = await call(memoryRouter.list, undefined, context());
    await call(memoryRouter.delete, { id: note.id }, context());

    expect(updated).toMatchObject({ content: "Likes coffee" });
    expect(list).toEqual({ entries: [updated] });
    expect(await call(memoryRouter.list, undefined, context())).toEqual({
      entries: [],
    });
  });

  it("maps service errors", async () => {
    const note = add("Likes tea");

    await expect(
      call(memoryRouter.delete, { id: "missing" }, context()),
    ).rejects.toMatchObject({ code: "MEMORY_NOT_FOUND", status: 404 });
    await expect(
      call(memoryRouter.updateNote, { id: note.id, content: " " }, context()),
    ).rejects.toMatchObject({ code: "INVALID_MEMORY", status: 400 });
    await expect(
      call(
        memoryRouter.updateNote,
        { id: "missing", content: "Likes coffee" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "MEMORY_NOT_FOUND", status: 404 });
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
              createdAt: new Date(),
              updatedAt: new Date(),
              internal: "must-not-leak",
            },
          ],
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
