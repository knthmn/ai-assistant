import type { InputSubmissionDraft } from "@earendil-works/pi-durable";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { timerTable } from "@/server/database/timer.schema";
import { TimerService, TIMERS_MAX } from "@/server/services/TimerService";
import { useTestDependencies } from "@/server/testUtils";
import { formatZoned } from "@/server/timers/schedule";

const ZONE = "Europe/Berlin";

describe("TimerService", () => {
  const pokes = vi.fn();
  const { getContainer, nukeAppState, agentSubmissions } = useTestDependencies({
    timerScheduler: {
      start: vi.fn(),
      poke: pokes,
      close: () => Promise.resolve(),
    },
  });
  let previousZone: string | undefined;

  beforeAll(() => {
    previousZone = process.env["TZ"];
    process.env["TZ"] = ZONE;
  });

  afterAll(() => {
    if (previousZone === undefined) delete process.env["TZ"];
    else process.env["TZ"] = previousZone;
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-01T05:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    nukeAppState();
    agentSubmissions.length = 0;
    pokes.mockClear();
  });

  function timers() {
    return getContainer().cradle.timer;
  }

  function local(date: Date) {
    return formatZoned(date, ZONE);
  }

  function wakes() {
    return agentSubmissions.map((draft) => ({
      content: draft.type === "input" ? draft.content : undefined,
      requestId: draft.requestId,
    }));
  }

  describe("create", () => {
    it("creates a one-time timer at a local time", () => {
      const timer = timers()
        .create({ note: "  Call the dentist  ", at: "2026-07-01T09:30" })
        ._unsafeUnwrap();

      expect(timer).toMatchObject({
        note: "Call the dentist",
        kind: "once",
        cron: null,
        localAt: "2026-07-01T09:30",
        timeZone: ZONE,
      });
      expect(local(timer.nextRunAt)).toBe("2026-07-01 09:30 +02:00");
      expect(pokes).toHaveBeenCalledOnce();
    });

    it("creates a recurring timer with its first run", () => {
      const timer = timers()
        .create({ note: "Daily summary", cron: "0 8 * * *" })
        ._unsafeUnwrap();

      expect(timer).toMatchObject({ kind: "cron", cron: "0 8 * * *" });
      expect(local(timer.nextRunAt)).toBe("2026-07-01 08:00 +02:00");
    });

    it.each([
      [{ at: "2026-07-01T09:30" }, "A timer needs a note."],
      [{ note: "x".repeat(2001), at: "2026-07-01T09:30" }, "at most 2000"],
      [{ note: "Hi" }, "Give at for a one-time timer or cron"],
      [
        { note: "Hi", at: "2026-07-01T09:30", cron: "0 8 * * *" },
        "Give either at or cron, not both.",
      ],
      [
        { note: "Hi", at: "2026-07-01T06:30" },
        "2026-07-01T06:30 is in the past. It is now 2026-07-01 07:00 +02:00 in Europe/Berlin.",
      ],
      [{ note: "Hi", at: "2031-08-01T06:30" }, "more than 5 years ahead"],
      [{ note: "Hi", cron: "* * * * *" }, "more often than every 5 minutes"],
    ])("rejects %o", (input, message) => {
      const error = timers().create(input)._unsafeUnwrapErr();

      expect(error.type).toBe("INVALID_TIMER");
      expect(error.type === "INVALID_TIMER" && error.data.message).toContain(
        message,
      );
      expect(timers().list()).toEqual([]);
      expect(pokes).not.toHaveBeenCalled();
    });

    it("keeps at most the limit of timers", () => {
      const { database } = getContainer().cradle;
      database
        .insert(timerTable)
        .values(
          Array.from({ length: TIMERS_MAX }, (_, index) => ({
            id: `timer-${String(index)}`,
            note: "Hi",
            kind: "once" as const,
            localAt: "2026-07-02T08:00",
            nextRunAt: new Date("2026-07-02T06:00:00Z"),
            revision: 1,
            updatedAt: new Date(),
          })),
        )
        .run();

      expect(
        timers().create({ note: "One more", at: "2026-07-02T08:00" }),
      ).toEqual(
        expect.objectContaining({ error: { type: "TOO_MANY_TIMERS" } }),
      );
    });
  });

  describe("list, update and delete", () => {
    it("lists timers by their next run", () => {
      timers().create({ note: "Later", at: "2026-07-03T08:00" });
      timers().create({ note: "Sooner", at: "2026-07-01T08:00" });
      timers().create({ note: "Daily", cron: "0 8 * * *" });

      expect(
        timers()
          .list()
          .map((timer) => timer.note),
      ).toEqual(["Sooner", "Daily", "Later"]);
    });

    it("changes only the note and keeps the next run", () => {
      const created = timers()
        .create({ note: "Daily", cron: "0 8 * * *" })
        ._unsafeUnwrap();

      const changed = timers()
        .update(created.id, { note: "Daily summary" })
        ._unsafeUnwrap();

      expect(changed).toMatchObject({
        note: "Daily summary",
        cron: "0 8 * * *",
      });
      expect(changed.nextRunAt).toEqual(created.nextRunAt);
    });

    it("changes a one-time timer into a recurring one", () => {
      const created = timers()
        .create({ note: "Once", at: "2026-07-05T08:00" })
        ._unsafeUnwrap();

      const changed = timers()
        .update(created.id, { cron: "0 18 * * 1" })
        ._unsafeUnwrap();

      expect(changed).toMatchObject({
        note: "Once",
        kind: "cron",
        cron: "0 18 * * 1",
        localAt: null,
      });
      expect(local(changed.nextRunAt)).toBe("2026-07-06 18:00 +02:00");
    });

    it("reports an unknown timer", () => {
      expect(
        timers().update("missing", { note: "Hi" })._unsafeUnwrapErr(),
      ).toEqual({ type: "TIMER_NOT_FOUND" });
      expect(timers().delete("missing")._unsafeUnwrapErr()).toEqual({
        type: "TIMER_NOT_FOUND",
      });
    });

    it("deletes a timer", () => {
      const created = timers()
        .create({ note: "Once", at: "2026-07-05T08:00" })
        ._unsafeUnwrap();
      pokes.mockClear();

      timers().delete(created.id)._unsafeUnwrap();

      expect(timers().list()).toEqual([]);
      expect(pokes).toHaveBeenCalledOnce();
    });
  });

  describe("fireDue", () => {
    const startedAt = new Date("2026-07-01T00:00:00Z");

    it("wakes the agent for a one-time timer and deletes it", async () => {
      const timer = timers()
        .create({ note: "Call the dentist", at: "2026-07-01T09:30" })
        ._unsafeUnwrap();
      expect(timers().nextDue()).toEqual(timer.nextRunAt);
      vi.setSystemTime(new Date("2026-07-01T07:30:10Z"));

      await timers().fireDue({ startedAt });

      expect(agentSubmissions).toEqual([
        {
          type: "input",
          content: `[2026-07-01 09:30 +02:00]\n[timer ${timer.id}] Due 2026-07-01 09:30 +02:00. Schedule: once at 2026-07-01T09:30 (Europe/Berlin).\nCall the dentist`,
          requestId: `timer:${timer.id}:${String(timer.nextRunAt.getTime())}`,
          whenBusy: "followUp",
          entry: {
            kind: "timer.wake",
            data: { timerId: timer.id, dueAt: timer.nextRunAt.getTime() },
          },
        },
      ]);
      expect(timers().list()).toEqual([]);
      expect(timers().nextDue()).toBeUndefined();
    });

    it("does nothing before a timer is due", async () => {
      timers().create({ note: "Later", at: "2026-07-01T09:30" });
      vi.setSystemTime(new Date("2026-07-01T07:29:59Z"));

      await timers().fireDue({ startedAt });

      expect(agentSubmissions).toEqual([]);
      expect(timers().list()).toHaveLength(1);
    });

    it("moves a recurring timer to its next run", async () => {
      const timer = timers()
        .create({ note: "Daily summary", cron: "0 8 * * *" })
        ._unsafeUnwrap();
      vi.setSystemTime(new Date("2026-07-01T06:00:00Z"));

      await timers().fireDue({ startedAt });

      expect(wakes()).toEqual([
        {
          content: `[2026-07-01 08:00 +02:00]\n[timer ${timer.id}] Due 2026-07-01 08:00 +02:00. Schedule: cron 0 8 * * * (Europe/Berlin).\nDaily summary`,
          requestId: `timer:${timer.id}:${String(timer.nextRunAt.getTime())}`,
        },
      ]);
      expect(local(timers().list()[0]?.nextRunAt ?? new Date(0))).toBe(
        "2026-07-02 08:00 +02:00",
      );
    });

    it("wakes the agent once for missed runs of a recurring timer and says it is late", async () => {
      const timer = timers()
        .create({ note: "Daily summary", cron: "0 8 * * *" })
        ._unsafeUnwrap();
      const now = new Date("2026-07-04T09:05:00Z");
      vi.setSystemTime(now);

      await timers().fireDue({ startedAt: now });
      await timers().fireDue({ startedAt: now });

      expect(wakes()).toEqual([
        {
          content: `[2026-07-04 11:05 +02:00]\n[timer ${timer.id}] Late: it was due 2026-07-01 08:00 +02:00, 3 d 3 h ago, while the app was not running. 3 more runs were missed. Schedule: cron 0 8 * * * (Europe/Berlin). Decide whether to act on it now.\nDaily summary`,
          requestId: `timer:${timer.id}:${String(timer.nextRunAt.getTime())}`,
        },
      ]);
      expect(local(timers().list()[0]?.nextRunAt ?? new Date(0))).toBe(
        "2026-07-05 08:00 +02:00",
      );
    });

    it("says a timer is late without blaming downtime when the app was running", async () => {
      const timer = timers()
        .create({ note: "Call the dentist", at: "2026-07-01T09:30" })
        ._unsafeUnwrap();
      vi.setSystemTime(new Date("2026-07-01T07:35:00Z"));

      await timers().fireDue({ startedAt });

      expect(wakes()[0]?.content).toBe(
        `[2026-07-01 09:35 +02:00]\n[timer ${timer.id}] Late: it was due 2026-07-01 09:30 +02:00, 5 min ago. Schedule: once at 2026-07-01T09:30 (Europe/Berlin). Decide whether to act on it now.\nCall the dentist`,
      );
    });

    it("keeps a timer when the agent cannot take the wake, and retries with the same request", async () => {
      const timer = timers()
        .create({ note: "Call the dentist", at: "2026-07-01T09:30" })
        ._unsafeUnwrap();
      vi.setSystemTime(new Date("2026-07-01T07:30:00Z"));
      const cradle = getContainer().cradle;
      const requests: (string | undefined)[] = [];
      const failing = new TimerService({
        ...cradle,
        agent: {
          ...cradle.agent,
          enqueue: (draft: InputSubmissionDraft) => {
            requests.push(draft.requestId);
            return Promise.reject(new Error("agent down"));
          },
        },
      });

      await expect(failing.fireDue({ startedAt })).rejects.toThrow(
        "agent down",
      );
      expect(timers().list()).toHaveLength(1);

      vi.setSystemTime(new Date("2026-07-01T07:31:00Z"));
      await timers().fireDue({ startedAt });

      expect(requests).toEqual([
        `timer:${timer.id}:${String(timer.nextRunAt.getTime())}`,
      ]);
      expect(wakes().map((wake) => wake.requestId)).toEqual(requests);
      expect(timers().list()).toEqual([]);
    });

    it("keeps a change made while the wake was sent", async () => {
      const timer = timers()
        .create({ note: "Daily summary", cron: "0 8 * * *" })
        ._unsafeUnwrap();
      vi.setSystemTime(new Date("2026-07-01T06:00:00Z"));
      const cradle = getContainer().cradle;
      const racing = new TimerService({
        ...cradle,
        agent: {
          ...cradle.agent,
          enqueue: () => {
            timers().update(timer.id, { cron: "0 20 * * *" });
            return Promise.resolve();
          },
        },
      });

      await racing.fireDue({ startedAt });

      const [changed] = timers().list();
      expect(changed?.cron).toBe("0 20 * * *");
      expect(local(changed?.nextRunAt ?? new Date(0))).toBe(
        "2026-07-01 20:00 +02:00",
      );
    });
  });

  describe("reconcileZone", () => {
    it("moves future recurring runs to the current zone and keeps missed ones", () => {
      const future = timers()
        .create({ note: "Daily", cron: "0 8 * * *" })
        ._unsafeUnwrap();
      const missed = timers()
        .create({ note: "Soon", cron: "15 7 * * *" })
        ._unsafeUnwrap();
      vi.setSystemTime(new Date("2026-07-01T05:30:00Z"));
      process.env["TZ"] = "Australia/Melbourne";
      try {
        timers().reconcileZone();
      } finally {
        process.env["TZ"] = ZONE;
      }

      const byId = new Map(
        timers()
          .list()
          .map((timer) => [timer.id, timer]),
      );
      expect(byId.get(future.id)?.nextRunAt.toISOString()).toBe(
        "2026-07-01T22:00:00.000Z",
      );
      expect(byId.get(missed.id)?.nextRunAt).toEqual(missed.nextRunAt);
    });
  });
});
