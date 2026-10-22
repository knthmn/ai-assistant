import { describe, expect, it } from "vite-plus/test";

import {
  countCronRuns,
  formatDuration,
  formatZoned,
  MISSED_RUNS_MAX,
  nextCronRun,
  parseCron,
  parseLocalTime,
} from "@/server/timers/schedule";

const BERLIN = "Europe/Berlin";
const MELBOURNE = "Australia/Melbourne";

function runs(expression: string, zone: string, from: string, count: number) {
  const result: string[] = [];
  let after = new Date(from);
  for (let index = 0; index < count; index++) {
    const next = nextCronRun(expression, zone, after);
    if (next === undefined) break;
    result.push(formatZoned(next, zone));
    after = next;
  }
  return result;
}

describe("parseLocalTime", () => {
  it("reads a local time in the zone", () => {
    expect(
      parseLocalTime("2026-07-01T08:00", BERLIN)._unsafeUnwrap().toISOString(),
    ).toBe("2026-07-01T06:00:00.000Z");
    expect(
      parseLocalTime("2026-07-01T08:00", MELBOURNE)
        ._unsafeUnwrap()
        .toISOString(),
    ).toBe("2026-06-30T22:00:00.000Z");
  });

  it("moves a time in a DST gap forward and takes the earlier of two times", () => {
    expect(
      formatZoned(
        parseLocalTime("2026-03-29T02:30", BERLIN)._unsafeUnwrap(),
        BERLIN,
      ),
    ).toBe("2026-03-29 03:30 +02:00");
    expect(
      formatZoned(
        parseLocalTime("2026-10-25T02:30", BERLIN)._unsafeUnwrap(),
        BERLIN,
      ),
    ).toBe("2026-10-25 02:30 +02:00");
    expect(
      formatZoned(
        parseLocalTime("2026-10-04T02:30", MELBOURNE)._unsafeUnwrap(),
        MELBOURNE,
      ),
    ).toBe("2026-10-04 03:30 +11:00");
  });

  it.each([
    "2026-07-01 08:00",
    "2026-07-01T08:00:00",
    "2026-07-01T08:00+02:00",
    "2026-07-01T08:00Z",
    "tomorrow",
  ])("rejects %s, which is not YYYY-MM-DDTHH:mm", (at) => {
    expect(parseLocalTime(at, BERLIN)._unsafeUnwrapErr()).toContain(
      "YYYY-MM-DDTHH:mm",
    );
  });

  it("rejects a date that does not exist", () => {
    expect(parseLocalTime("2026-02-30T08:00", BERLIN)._unsafeUnwrapErr()).toBe(
      "2026-02-30T08:00 is not a valid date and time.",
    );
  });
});

describe("parseCron", () => {
  const from = new Date("2026-07-01T00:00:00Z");

  it("accepts a 5-field schedule and normalizes the spaces", () => {
    expect(parseCron(" 0  8 * * 1-5 ", BERLIN, from)._unsafeUnwrap()).toBe(
      "0 8 * * 1-5",
    );
  });

  it.each(["0 0 8 * * *", "@daily", "0 8 * *"])(
    "rejects %s, which does not have 5 fields",
    (expression) => {
      expect(parseCron(expression, BERLIN, from)._unsafeUnwrapErr()).toContain(
        "is not a 5-field cron schedule",
      );
    },
  );

  it("rejects an invalid schedule", () => {
    expect(parseCron("61 8 * * *", BERLIN, from)._unsafeUnwrapErr()).toContain(
      "is not a valid cron schedule",
    );
  });

  it("rejects a schedule that never runs", () => {
    expect(parseCron("0 8 30 2 *", BERLIN, from)._unsafeUnwrapErr()).toBe(
      "0 8 30 2 * never runs.",
    );
  });

  it.each(["* * * * *", "*/4 * * * *", "0,1 9 * * *"])(
    "rejects %s, which runs more often than every 5 minutes",
    (expression) => {
      expect(parseCron(expression, BERLIN, from)._unsafeUnwrapErr()).toContain(
        "runs more often than every 5 minutes",
      );
    },
  );

  it("accepts a schedule every 5 minutes", () => {
    expect(parseCron("*/5 * * * *", BERLIN, from).isOk()).toBe(true);
  });
});

describe("nextCronRun", () => {
  it("keeps the wall-clock time across DST changes", () => {
    expect(runs("0 8 * * *", BERLIN, "2026-03-27T12:00:00Z", 3)).toEqual([
      "2026-03-28 08:00 +01:00",
      "2026-03-29 08:00 +02:00",
      "2026-03-30 08:00 +02:00",
    ]);
    expect(runs("0 8 * * *", MELBOURNE, "2026-04-03T12:00:00Z", 3)).toEqual([
      "2026-04-04 08:00 +11:00",
      "2026-04-05 08:00 +10:00",
      "2026-04-06 08:00 +10:00",
    ]);
  });

  it("runs a job in the DST gap once, later that hour", () => {
    expect(runs("30 2 * * *", BERLIN, "2026-03-28T12:00:00Z", 2)).toEqual([
      "2026-03-29 03:30 +02:00",
      "2026-03-30 02:30 +02:00",
    ]);
  });

  it("runs a job in the repeated hour once", () => {
    expect(runs("30 2 * * *", BERLIN, "2026-10-24T12:00:00Z", 2)).toEqual([
      "2026-10-25 02:30 +02:00",
      "2026-10-26 02:30 +01:00",
    ]);
  });

  it("returns the first run strictly after the time", () => {
    const at = new Date("2026-07-01T06:00:00Z");
    expect(nextCronRun("0 8 * * *", BERLIN, at)?.toISOString()).toBe(
      "2026-07-02T06:00:00.000Z",
    );
  });
});

describe("countCronRuns", () => {
  it("counts the runs after the start, up to and with the end", () => {
    expect(
      countCronRuns(
        "0 8 * * *",
        BERLIN,
        new Date("2026-07-01T06:00:00Z"),
        new Date("2026-07-04T06:00:00Z"),
      ),
    ).toBe(3);
  });

  it("stops counting at the cap", () => {
    expect(
      countCronRuns(
        "*/5 * * * *",
        BERLIN,
        new Date("2026-01-01T00:00:00Z"),
        new Date("2026-03-01T00:00:00Z"),
      ),
    ).toBe(MISSED_RUNS_MAX);
  });
});

describe("formatZoned and formatDuration", () => {
  it("formats a time with its offset", () => {
    expect(formatZoned(new Date("2026-01-05T20:07:00Z"), MELBOURNE)).toBe(
      "2026-01-06 07:07 +11:00",
    );
    expect(formatZoned(new Date("2026-01-05T20:07:00Z"), "UTC")).toBe(
      "2026-01-05 20:07 +00:00",
    );
  });

  it.each([
    [30_000, "less than 1 min"],
    [5 * 60_000, "5 min"],
    [(3 * 60 + 5) * 60_000, "3 h 5 min"],
    [(2 * 24 * 60 + 4 * 60 + 9) * 60_000, "2 d 4 h"],
  ])("formats %d ms as %s", (milliseconds, text) => {
    expect(formatDuration(milliseconds)).toBe(text);
  });
});
