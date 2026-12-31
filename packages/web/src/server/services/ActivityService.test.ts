import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  ACTIVITY_TEXT_MAX_LENGTH,
  type ActivityLevel,
} from "@/definitions/activity.defn";
import { activityTable } from "@/server/database/activity.schema";
import { ActivityService } from "@/server/services/ActivityService";
import { useTestDependencies } from "@/server/testUtils";

describe("ActivityService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function service() {
    const { activityEvents, database, redactor } = getContainer().cradle;
    return new ActivityService({ activityEvents, database, redactor });
  }

  function append(
    text: string,
    options: {
      level?: ActivityLevel;
      sourceId?: string;
      threadId?: string | null;
    } = {},
  ) {
    return service()
      .append({
        level: options.level ?? "info",
        text,
        sourceId: options.sourceId,
        threadId: options.threadId,
      })
      ._unsafeUnwrap();
  }

  function list(
    options: {
      cursor?: string;
      minLevel?: ActivityLevel;
      limit?: number;
      since?: Date;
    } = {},
  ) {
    return service().list({
      cursor: options.cursor,
      minLevel: options.minLevel ?? "info",
      limit: options.limit ?? 50,
      since: options.since,
    });
  }

  function backdate(id: string, createdAt: Date) {
    const row = getContainer()
      .cradle.database.update(activityTable)
      .set({ createdAt })
      .where(eq(activityTable.id, id))
      .returning({ createdAt: activityTable.createdAt })
      .get();
    if (row === undefined) throw new Error(`No activity ${id}`);
    return row.createdAt;
  }

  it("appends and maps an activity entry without exposing its source", () => {
    const activity = append("  Updated the account  ", {
      level: "warning",
      sourceId: "task:1",
    });

    expect(activity).toMatchObject({
      level: "warning",
      text: "Updated the account",
    });
    expect(activity.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(activity.createdAt).toBeInstanceOf(Date);
    expect(list().entries).toEqual([activity]);
  });

  it("stores an activity source only once and publishes only the insert", () => {
    const events: unknown[] = [];
    const unsubscribe = getContainer().cradle.activityEvents.subscribe(
      "activity",
      (event) => events.push(event),
    );

    try {
      const first = append("First result", { sourceId: "task:1" });
      const replay = append("Different replay text", {
        level: "failure",
        sourceId: "task:1",
      });

      expect(replay).toEqual(first);
      expect(list({ minLevel: "verbose" }).entries).toEqual([first]);
      expect(events).toEqual([{ type: "changed" }]);
    } finally {
      unsubscribe();
    }
  });

  it("pages newest first without gaps or duplicates", () => {
    const appended = Array.from({ length: 5 }, (_, index) =>
      append(`Activity ${String(index)}`),
    );

    const first = list({ limit: 2 });
    const firstCursor = first.entries.at(-1)?.id;
    if (firstCursor === undefined) throw new Error("First page is empty");
    const second = list({ limit: 2, cursor: firstCursor });
    const secondCursor = second.entries.at(-1)?.id;
    if (secondCursor === undefined) throw new Error("Second page is empty");
    const third = list({ limit: 2, cursor: secondCursor });

    expect([first.hasMore, second.hasMore, third.hasMore]).toEqual([
      true,
      true,
      false,
    ]);
    expect(
      [...first.entries, ...second.entries, ...third.entries].map(
        (entry) => entry.id,
      ),
    ).toEqual(appended.map((entry) => entry.id).reverse());
  });

  it("returns the newest entry id of any level", () => {
    expect(service().latestId()).toBeNull();

    append("Completed", { level: "failure" });
    const newest = append("Ignored receipt", { level: "verbose" });

    expect(service().latestId()).toBe(newest.id);
  });

  it("filters the list to entries at or above the minimum level", () => {
    const verbose = append("Ignored receipt", { level: "verbose" });
    const info = append("Completed", { level: "info" });
    const warning = append("Partially completed", { level: "warning" });
    const failure = append("Could not complete", { level: "failure" });

    expect(list().entries).toEqual([failure, warning, info]);
    expect(list({ minLevel: "verbose" }).entries).toEqual([
      failure,
      warning,
      info,
      verbose,
    ]);
    expect(list({ minLevel: "warning" }).entries).toEqual([failure, warning]);
    expect(list({ minLevel: "failure" }).entries).toEqual([failure]);
  });

  it("filters the list to entries created at or after since", () => {
    const old = append("Old work");
    const boundary = append("Boundary work");
    const recent = append("Recent work");
    const since = new Date("2026-01-02T00:00:00Z");
    backdate(old.id, new Date(since.getTime() - 1));
    const boundaryAt = backdate(boundary.id, since);
    const recentAt = backdate(recent.id, new Date("2026-01-03T00:00:00Z"));

    expect(list({ since }).entries).toEqual([
      { ...recent, createdAt: recentAt },
      { ...boundary, createdAt: boundaryAt },
    ]);
    expect(list().entries).toHaveLength(3);
  });

  it("filters search results to entries created at or after since", () => {
    const old = append("Electricity bill paid", { level: "warning" });
    const recent = append("Electricity bill archived", { level: "warning" });
    const since = new Date("2026-01-02T00:00:00Z");
    backdate(old.id, new Date("2026-01-01T00:00:00Z"));
    const recentAt = backdate(recent.id, since);

    expect(service().search({ text: "electricity", since, limit: 10 })).toEqual(
      [{ ...recent, createdAt: recentAt }],
    );
    expect(
      service().search({ text: "el", minLevel: "warning", since, limit: 10 }),
    ).toEqual([{ ...recent, createdAt: recentAt }]);
    expect(
      service().search({
        text: "electricity",
        minLevel: "failure",
        since,
        limit: 10,
      }),
    ).toEqual([]);
  });

  it("searches all levels, keeps relevance order and filters by minimum level", () => {
    const warning = append("Electricity bill archived", {
      level: "warning",
    });
    const verbose = append("Electricity bill receipt needed no action", {
      level: "verbose",
    });
    for (let index = 0; index < 3; index++) {
      append(`Electricity note ${String(index)}`);
    }

    expect(
      service()
        .search({ text: "electricity bill receipt", limit: 2 })
        .map((entry) => entry.id),
    ).toEqual([verbose.id, warning.id]);
    expect(
      service().search({
        text: "electricity bill",
        minLevel: "warning",
        limit: 10,
      }),
    ).toEqual([warning]);
    expect(
      service()
        .search({ text: "electricity bill", minLevel: "info", limit: 10 })
        .map((entry) => entry.id),
    ).not.toContain(verbose.id);
  });

  it("marks new entries as recorded and older rows as not recorded", () => {
    const recorded = append("Recorded work", { threadId: null });
    const unknown = append("Unknown origin");
    const { database } = getContainer().cradle;
    database.run(
      sql`INSERT INTO activity (id, level, text, created_at) VALUES ('00000000-0000-7000-8000-000000000001', 'info', 'Older work', 0)`,
    );

    expect(recorded).toMatchObject({ threadId: null, threadRecorded: true });
    expect(unknown).toMatchObject({ threadId: null, threadRecorded: false });
    expect(list().entries.map((entry) => entry.threadRecorded)).toEqual([
      false,
      true,
      false,
    ]);
  });

  it("counts recent problems and returns the newest problems and work", () => {
    const old = append("Old failure", { level: "failure" });
    backdate(old.id, new Date("2026-01-01T00:00:00Z"));
    const work = Array.from({ length: 6 }, (_, index) =>
      append(`Work ${String(index)}`),
    );
    const failure = append("Could not complete", { level: "failure" });
    const warnings = Array.from({ length: 5 }, (_, index) =>
      append(`Warning ${String(index)}`, { level: "warning" }),
    );
    append("Skipped", { level: "verbose" });

    const overview = service().overview({
      problemsSince: new Date("2026-01-02T00:00:00Z"),
    });

    expect(overview).toEqual({
      failures: 1,
      warnings: 5,
      problems: warnings.toReversed(),
      work: work.toReversed().slice(0, 5),
    });
    expect(overview.problems).not.toContainEqual(failure);
  });

  it("trims text and rejects empty or overlong text", () => {
    expect(append("  Kept  ").text).toBe("Kept");
    expect(
      service().append({ level: "info", text: "  " })._unsafeUnwrapErr(),
    ).toMatchObject({ type: "INVALID_ACTIVITY" });
    expect(
      service()
        .append({
          level: "info",
          text: "x".repeat(ACTIVITY_TEXT_MAX_LENGTH + 1),
        })
        ._unsafeUnwrapErr(),
    ).toMatchObject({ type: "INVALID_ACTIVITY" });
    expect(append("x".repeat(ACTIVITY_TEXT_MAX_LENGTH)).text).toHaveLength(
      ACTIVITY_TEXT_MAX_LENGTH,
    );
  });

  it("redacts secret values before storing text", () => {
    const { secret } = getContainer().cradle;
    const declared = secret
      .declare({ key: "anki", mode: "reveal", hosts: [] })
      ._unsafeUnwrap().secret;
    secret
      .setValue({
        id: declared.id,
        revision: declared.revision,
        value: "hunter2-very-secret",
      })
      ._unsafeUnwrap();

    const activity = append("  Provider returned hunter2-very-secret  ");

    expect(activity.text).toBe("Provider returned [secret anki]");
    expect(list().entries[0]?.text).toBe("Provider returned [secret anki]");
  });

  it("enforces activity levels in the database", () => {
    expect(() =>
      getContainer().cradle.database.run(
        sql`INSERT INTO activity (id, level, text, created_at) VALUES ('x', 'unknown', 'Text', 0)`,
      ),
    ).toThrow();
  });
});
