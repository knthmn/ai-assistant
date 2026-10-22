import { pino } from "pino";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  TIMER_CHECK_MAX_MS,
  TimerScheduler,
  type TimerSource,
} from "@/server/timers/TimerScheduler";

const START = new Date("2026-07-01T06:00:00Z");

function fakeSource(dueTimes: Date[]) {
  const fired: { at: number; startedAt: Date }[] = [];
  let fail = false;
  let block: Promise<void> | undefined;
  const source: TimerSource & {
    fired: typeof fired;
    failNext(): void;
    blockWith(promise: Promise<void>): void;
    reconciled: number;
  } = {
    fired,
    reconciled: 0,
    nextDue: () => dueTimes[0],
    fireDue: async (options) => {
      if (block !== undefined) await block;
      if (fail) {
        fail = false;
        throw new Error("agent down");
      }
      fired.push({ at: Date.now(), startedAt: options.startedAt });
      while (dueTimes[0] !== undefined && dueTimes[0].getTime() <= Date.now()) {
        dueTimes.shift();
      }
    },
    reconcileZone: () => {
      source.reconciled++;
    },
    failNext: () => {
      fail = true;
    },
    blockWith: (promise) => {
      block = promise;
    },
  };
  return source;
}

describe("TimerScheduler", () => {
  let scheduler: TimerScheduler;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    scheduler = new TimerScheduler({
      logger: pino({ level: "silent" }),
      redactor: { redact: (text) => text },
    });
  });

  afterEach(async () => {
    await scheduler.close();
    vi.useRealTimers();
  });

  it("reconciles once and fires a due timer at its time", async () => {
    const due = new Date(START.getTime() + 30_000);
    const source = fakeSource([due]);

    scheduler.start(source);
    scheduler.start(source);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(source.fired).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    expect(source.reconciled).toBe(1);
    expect(source.fired).toEqual([{ at: due.getTime(), startedAt: START }]);
  });

  it("fires timers that are already due at once", async () => {
    const source = fakeSource([new Date(START.getTime() - 3_600_000)]);

    scheduler.start(source);
    await vi.advanceTimersByTimeAsync(0);

    expect(source.fired).toHaveLength(1);
  });

  it("checks at least every minute for a far timer", async () => {
    const source = fakeSource([new Date(START.getTime() + 10 * 60_000)]);
    const nextDue = vi.spyOn(source, "nextDue");

    scheduler.start(source);
    await vi.advanceTimersByTimeAsync(3 * TIMER_CHECK_MAX_MS);

    expect(nextDue.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(source.fired.length).toBe(3);
    await vi.advanceTimersByTimeAsync(7 * TIMER_CHECK_MAX_MS);
    expect(source.fired.at(-1)?.at).toBe(START.getTime() + 10 * 60_000);
  });

  it("re-arms when poked after a change", async () => {
    const dueTimes = [new Date(START.getTime() + 50_000)];
    const source = fakeSource(dueTimes);
    scheduler.start(source);

    dueTimes.unshift(new Date(START.getTime() + 5_000));
    scheduler.poke();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(source.fired.map((entry) => entry.at)).toEqual([
      START.getTime() + 5_000,
    ]);
  });

  it("retries a failed round after a minute, not at once", async () => {
    const source = fakeSource([START]);
    source.failNext();

    scheduler.start(source);
    await vi.advanceTimersByTimeAsync(TIMER_CHECK_MAX_MS - 1);
    expect(source.fired).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    expect(source.fired.map((entry) => entry.at)).toEqual([
      START.getTime() + TIMER_CHECK_MAX_MS,
    ]);
  });

  it("does not start a second round while one runs, and close waits for it", async () => {
    const source = fakeSource([START]);
    const gate = Promise.withResolvers<undefined>();
    source.blockWith(gate.promise);
    const fireDue = vi.spyOn(source, "fireDue");

    scheduler.start(source);
    await vi.advanceTimersByTimeAsync(0);
    scheduler.poke();
    await vi.advanceTimersByTimeAsync(2 * TIMER_CHECK_MAX_MS);
    expect(fireDue).toHaveBeenCalledOnce();

    let closed = false;
    const closing = scheduler.close().then(() => {
      closed = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(closed).toBe(false);
    gate.resolve(undefined);
    await closing;

    await vi.advanceTimersByTimeAsync(5 * TIMER_CHECK_MAX_MS);
    expect(fireDue).toHaveBeenCalledOnce();
  });

  it("does nothing when poked before it starts", async () => {
    scheduler.poke();
    await vi.advanceTimersByTimeAsync(5 * TIMER_CHECK_MAX_MS);
    expect(vi.getTimerCount()).toBe(0);
  });
});
