// @vitest-environment node

import { call } from "@orpc/server";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ActivityLevel } from "@/definitions/activity.defn";
import {
  CHAT_STREAM_HEARTBEAT_MS,
  CHAT_STREAM_LIFETIME_MS,
} from "@/definitions/message.defn";
import { revokeAll } from "@/server/auth/tokens";
import type { Cradle } from "@/server/cradle";
import { activityTable } from "@/server/database/activity.schema";
import { activityRouter } from "@/server/endpoints/activity.router";
import { useTestDependencies } from "@/server/testUtils";

describe("activityRouter", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();
  const streams: AsyncGenerator[] = [];
  let controller = new AbortController();

  afterEach(async () => {
    controller.abort();
    controller = new AbortController();
    await Promise.allSettled(streams.map((stream) => stream.return(undefined)));
    streams.length = 0;
    vi.useRealTimers();
    nukeAppState();
  });

  function context(cradle: Cradle = getContainer().cradle) {
    return { context: { headers: signedInHeaders(), cradle } };
  }

  function append(
    text: string,
    options: {
      level?: ActivityLevel;
    } = {},
  ) {
    return getContainer()
      .cradle.activity.append({
        level: options.level ?? "info",
        text,
      })
      ._unsafeUnwrap();
  }

  it("lists activity with defaults, pagination and minimum level", async () => {
    const info = append("First info");
    const warning = append("A warning", { level: "warning" });
    const verbose = append("Ignored input", { level: "verbose" });

    expect(await call(activityRouter.list, {}, context())).toEqual({
      entries: [warning, info],
      hasMore: false,
    });
    expect(
      await call(
        activityRouter.list,
        { minLevel: "verbose", limit: 2 },
        context(),
      ),
    ).toEqual({ entries: [verbose, warning], hasMore: true });
    expect(
      await call(
        activityRouter.list,
        { cursor: warning.id.toUpperCase(), minLevel: "verbose" },
        context(),
      ),
    ).toEqual({ entries: [info], hasMore: false });
    expect(
      await call(activityRouter.list, { minLevel: "warning" }, context()),
    ).toEqual({ entries: [warning], hasMore: false });
  });

  it("searches all levels and filters by minimum level", async () => {
    const warning = append("Electricity bill partially processed", {
      level: "warning",
    });
    const verbose = append("Electricity receipt needed no action", {
      level: "verbose",
    });

    expect(
      await call(
        activityRouter.search,
        { text: "electricity", limit: 10 },
        context(),
      ),
    ).toEqual(expect.arrayContaining([warning, verbose]));
    expect(
      await call(
        activityRouter.search,
        { text: "electricity", minLevel: "warning" },
        context(),
      ),
    ).toEqual([warning]);
  });

  it("passes since to list and search", async () => {
    const old = append("Electricity bill paid");
    const recent = append("Electricity bill archived");
    const since = new Date("2026-01-02T00:00:00Z");
    const { database } = getContainer().cradle;
    database
      .update(activityTable)
      .set({ createdAt: new Date("2026-01-01T00:00:00Z") })
      .where(eq(activityTable.id, old.id))
      .run();
    database
      .update(activityTable)
      .set({ createdAt: since })
      .where(eq(activityTable.id, recent.id))
      .run();
    const expected = { ...recent, createdAt: since };

    expect(await call(activityRouter.list, { since }, context())).toEqual({
      entries: [expected],
      hasMore: false,
    });
    expect(
      await call(
        activityRouter.search,
        { text: "electricity", since },
        context(),
      ),
    ).toEqual([expected]);
  });

  it("returns the overview", async () => {
    const failure = append("Could not complete", { level: "failure" });
    const work = append("Completed");

    expect(
      await call(
        activityRouter.overview,
        { problemsSince: new Date(0) },
        context(),
      ),
    ).toEqual({ failures: 1, warnings: 0, problems: [failure], work: [work] });
  });

  it("strips undeclared service fields from list and search output", async () => {
    const entry = {
      id: "0195f4b0-8c00-7000-8000-000000000001",
      level: "info" as const,
      text: "Completed",
      threadId: null,
      threadRecorded: true,
      createdAt: new Date(),
      sourceId: "must-not-leak",
    };
    const cradle = {
      ...getContainer().cradle,
      activity: {
        list: () => ({ entries: [entry], hasMore: false }),
        search: () => [entry],
      },
    } as unknown as Cradle;

    const page = await call(activityRouter.list, {}, context(cradle));
    const search = await call(
      activityRouter.search,
      { text: "completed" },
      context(cradle),
    );

    expect(JSON.stringify([page, search])).not.toContain("must-not-leak");
  });

  async function open() {
    const stream = await call(activityRouter.stream, undefined, {
      ...context(),
      signal: controller.signal,
    });
    streams.push(stream);
    return async () => {
      const result = await stream.next();
      if (result.done === true) throw new Error("stream ended");
      return result.value;
    };
  }

  it("starts the stream with a ready event without a latest id when empty", async () => {
    const next = await open();

    await expect(next()).resolves.toEqual({ type: "ready", latestId: null });
  });

  it("sends the newest entry id, verbose included, in the ready event", async () => {
    append("Material work");
    const newest = append("Ignored input", { level: "verbose" });
    const next = await open();

    await expect(next()).resolves.toEqual({
      type: "ready",
      latestId: newest.id,
    });
  });

  it("streams a changed signal after a new entry", async () => {
    const next = await open();
    await next();
    append("New activity");

    await expect(next()).resolves.toEqual({ type: "changed" });
  });

  it("sends a heartbeat event", async () => {
    vi.useFakeTimers();
    const next = await open();
    await next();

    await vi.advanceTimersByTimeAsync(CHAT_STREAM_HEARTBEAT_MS);

    await expect(next()).resolves.toEqual({ type: "heartbeat" });
  });

  it("ends the stream when the session is deleted at a heartbeat", async () => {
    vi.useFakeTimers();
    const next = await open();
    await next();
    revokeAll(getContainer().cradle.database, { passkeys: false });

    await vi.advanceTimersByTimeAsync(CHAT_STREAM_HEARTBEAT_MS);

    await expect(next()).rejects.toThrow("stream ended");
  });

  it("ends the stream after its lifetime", async () => {
    vi.useFakeTimers();
    const next = await open();
    await next();
    const heartbeats = CHAT_STREAM_LIFETIME_MS / CHAT_STREAM_HEARTBEAT_MS;
    for (let index = 1; index < heartbeats; index++) {
      await vi.advanceTimersByTimeAsync(CHAT_STREAM_HEARTBEAT_MS);
      await expect(next()).resolves.toEqual({ type: "heartbeat" });
    }

    await vi.advanceTimersByTimeAsync(CHAT_STREAM_HEARTBEAT_MS);

    await expect(next()).rejects.toThrow("stream ended");
  });

  it("stops the heartbeat and listener when the request ends", async () => {
    vi.useFakeTimers();
    const { activityEvents } = getContainer().cradle;
    const next = await open();
    await next();
    const pending = next();
    const timers = vi.getTimerCount();
    expect(activityEvents.size).toBe(1);

    controller.abort();

    await expect(pending).rejects.toThrow();
    expect(vi.getTimerCount()).toBe(timers - 1);
    expect(activityEvents.size).toBe(0);
  });

  it.each([
    ["list", () => call(activityRouter.list, {}, signedOutContext())],
    [
      "search",
      () =>
        call(activityRouter.search, { text: "activity" }, signedOutContext()),
    ],
    [
      "stream",
      () => call(activityRouter.stream, undefined, signedOutContext()),
    ],
  ])("rejects signed-out %s access", async (_name, run) => {
    await expect(run()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      status: 401,
    });
  });

  function signedOutContext() {
    return {
      context: {
        headers: new Headers(),
        cradle: getContainer().cradle,
      },
    };
  }
});
