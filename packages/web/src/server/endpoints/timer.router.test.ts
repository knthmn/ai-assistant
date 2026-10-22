import { call } from "@orpc/server";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { timerRouter } from "@/server/endpoints/timer.router";
import { useTestDependencies } from "@/server/testUtils";

describe("timerRouter", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function context() {
    return {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
  }

  function create(note: string) {
    return getContainer()
      .cradle.timer.create({ note, cron: "0 8 * * *" })
      ._unsafeUnwrap();
  }

  it("lists the timers", async () => {
    const timer = create("Daily summary");

    const list = await call(timerRouter.list, undefined, context());

    expect(list).toEqual([
      {
        id: timer.id,
        note: "Daily summary",
        kind: "cron",
        cron: "0 8 * * *",
        localAt: null,
        nextRunAt: timer.nextRunAt,
        timeZone: timer.timeZone,
        createdAt: timer.createdAt,
      },
    ]);
  });

  it("deletes a timer", async () => {
    const timer = create("Daily summary");
    const other = create("Weekly review");

    await call(timerRouter.delete, { id: timer.id }, context());

    expect(
      getContainer()
        .cradle.timer.list()
        .map((t) => t.id),
    ).toEqual([other.id]);
  });

  it("reports a missing timer", async () => {
    await expect(
      call(timerRouter.delete, { id: "missing" }, context()),
    ).rejects.toMatchObject({ code: "TIMER_NOT_FOUND", status: 404 });
  });

  it("rejects signed-out access", async () => {
    const signedOut = {
      context: { headers: new Headers(), cradle: getContainer().cradle },
    };
    await expect(
      call(timerRouter.list, undefined, signedOut),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
    await expect(
      call(timerRouter.delete, { id: "x" }, signedOut),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
  });
});
