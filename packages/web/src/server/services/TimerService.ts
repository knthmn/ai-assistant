import { asc, count, eq, gt, lte, and } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import {
  TIMER_NOTE_MAX_LENGTH,
  type TimerDto,
  type TimerKind,
} from "@/definitions/timer.defn";
import { BACKGROUND_INPUT_WHEN_BUSY } from "@/server/agent/inputOrder";
import type { Cradle } from "@/server/cradle";
import { timerTable } from "@/server/database/timer.schema";
import {
  countCronRuns,
  formatDuration,
  formatZoned,
  MISSED_RUNS_MAX,
  nextCronRun,
  parseCron,
  parseLocalTime,
  userTimeZone,
} from "@/server/timers/schedule";

export const TIMERS_MAX = 100;
export const TIMER_WAKE_KIND = "timer.wake";
export const TIMER_LATE_AFTER_MS = 60_000;
const TIMER_AHEAD_MAX_MS = 5 * 366 * 24 * 60 * 60_000;

type TimerRow = typeof timerTable.$inferSelect;

export type TimerInput = {
  note?: string | undefined;
  at?: string | undefined;
  cron?: string | undefined;
};

export type TimerError =
  | { type: "INVALID_TIMER"; data: { message: string } }
  | { type: "TOO_MANY_TIMERS" }
  | { type: "TIMER_NOT_FOUND" };

type Schedule = {
  kind: TimerKind;
  cron: string | null;
  localAt: string | null;
  nextRunAt: Date;
};

export class TimerService {
  constructor(private deps: Cradle) {}

  public list(): TimerDto[] {
    const zone = userTimeZone();
    return this.deps.database
      .select()
      .from(timerTable)
      .orderBy(asc(timerTable.nextRunAt), asc(timerTable.id))
      .all()
      .map((row) => toDto(row, zone));
  }

  public create(input: TimerInput): Result<TimerDto, TimerError> {
    const note = validateNote(input.note);
    if (note.isErr()) return err(note.error);
    if (input.at === undefined && input.cron === undefined) {
      return invalid(
        "Give at for a one-time timer or cron for a recurring one.",
      );
    }
    const zone = userTimeZone();
    const schedule = resolveSchedule(input, zone, new Date());
    if (schedule.isErr()) return err(schedule.error);

    const result = this.deps.database.transaction(
      (tx): Result<TimerRow, TimerError> => {
        const total =
          tx.select({ total: count() }).from(timerTable).get()?.total ?? 0;
        if (total >= TIMERS_MAX) return err({ type: "TOO_MANY_TIMERS" });
        return ok(
          tx
            .insert(timerTable)
            .values({
              id: v7(),
              note: note.value,
              ...schedule.value,
              revision: 1,
              updatedAt: new Date(),
            })
            .returning()
            .get(),
        );
      },
    );
    return result.map((row) => {
      this.deps.timerScheduler.poke();
      return toDto(row, zone);
    });
  }

  public update(id: string, input: TimerInput): Result<TimerDto, TimerError> {
    const note =
      input.note === undefined ? ok(undefined) : validateNote(input.note);
    if (note.isErr()) return err(note.error);
    const zone = userTimeZone();
    const schedule =
      input.at === undefined && input.cron === undefined
        ? ok(undefined)
        : resolveSchedule(input, zone, new Date());
    if (schedule.isErr()) return err(schedule.error);

    const result = this.deps.database.transaction(
      (tx): Result<TimerRow, TimerError> => {
        const row = tx
          .select()
          .from(timerTable)
          .where(eq(timerTable.id, id))
          .get();
        if (row === undefined) return err({ type: "TIMER_NOT_FOUND" });
        return ok(
          tx
            .update(timerTable)
            .set({
              ...(note.value === undefined ? {} : { note: note.value }),
              ...schedule.value,
              revision: row.revision + 1,
              updatedAt: new Date(),
            })
            .where(eq(timerTable.id, id))
            .returning()
            .get(),
        );
      },
    );
    return result.map((row) => {
      this.deps.timerScheduler.poke();
      return toDto(row, zone);
    });
  }

  public delete(id: string): Result<void, TimerError> {
    const deleted = this.deps.database
      .delete(timerTable)
      .where(eq(timerTable.id, id))
      .returning({ id: timerTable.id })
      .get();
    if (deleted === undefined) return err({ type: "TIMER_NOT_FOUND" });
    this.deps.timerScheduler.poke();
    return ok(undefined);
  }

  public nextDue(): Date | undefined {
    return this.deps.database
      .select({ nextRunAt: timerTable.nextRunAt })
      .from(timerTable)
      .orderBy(asc(timerTable.nextRunAt))
      .limit(1)
      .get()?.nextRunAt;
  }

  public async fireDue(options: { startedAt: Date }): Promise<void> {
    const due = this.deps.database
      .select()
      .from(timerTable)
      .where(lte(timerTable.nextRunAt, new Date()))
      .orderBy(asc(timerTable.nextRunAt), asc(timerTable.id))
      .all();
    for (const row of due) {
      const zone = userTimeZone();
      const dueAt = row.nextRunAt.getTime();
      await this.deps.agent.enqueue({
        type: "input",
        content: wakeText(row, zone, new Date(), options.startedAt),
        requestId: `timer:${row.id}:${String(dueAt)}`,
        whenBusy: BACKGROUND_INPUT_WHEN_BUSY,
        entry: { kind: TIMER_WAKE_KIND, data: { timerId: row.id, dueAt } },
      });
      this.#advance(row, zone);
    }
  }

  public reconcileZone(): void {
    const zone = userTimeZone();
    const now = new Date();
    this.deps.database.transaction((tx) => {
      const rows = tx
        .select()
        .from(timerTable)
        .where(and(eq(timerTable.kind, "cron"), gt(timerTable.nextRunAt, now)))
        .all();
      for (const row of rows) {
        if (row.cron === null) continue;
        const next = nextCronRun(row.cron, zone, now);
        if (next === undefined) {
          tx.delete(timerTable).where(eq(timerTable.id, row.id)).run();
        } else if (next.getTime() !== row.nextRunAt.getTime()) {
          tx.update(timerTable)
            .set({
              nextRunAt: next,
              revision: row.revision + 1,
              updatedAt: now,
            })
            .where(eq(timerTable.id, row.id))
            .run();
        }
      }
    });
  }

  #advance(fired: TimerRow, zone: string): void {
    this.deps.database.transaction((tx) => {
      const row = tx
        .select()
        .from(timerTable)
        .where(eq(timerTable.id, fired.id))
        .get();
      if (row === undefined || row.revision !== fired.revision) return;
      const now = new Date();
      const next =
        row.kind === "cron" && row.cron !== null
          ? nextCronRun(row.cron, zone, now)
          : undefined;
      if (next === undefined) {
        tx.delete(timerTable).where(eq(timerTable.id, row.id)).run();
        return;
      }
      tx.update(timerTable)
        .set({ nextRunAt: next, revision: row.revision + 1, updatedAt: now })
        .where(eq(timerTable.id, row.id))
        .run();
    });
  }
}

function invalid(message: string) {
  return err({ type: "INVALID_TIMER" as const, data: { message } });
}

function validateNote(note: string | undefined): Result<string, TimerError> {
  const trimmed = note?.trim() ?? "";
  if (trimmed === "") return invalid("A timer needs a note.");
  if (trimmed.length > TIMER_NOTE_MAX_LENGTH) {
    return invalid(
      `A note has at most ${String(TIMER_NOTE_MAX_LENGTH)} characters.`,
    );
  }
  return ok(trimmed);
}

function resolveSchedule(
  input: TimerInput,
  zone: string,
  now: Date,
): Result<Schedule, TimerError> {
  if (input.at !== undefined && input.cron !== undefined) {
    return invalid("Give either at or cron, not both.");
  }
  if (input.cron !== undefined) {
    const cron = parseCron(input.cron, zone, now);
    if (cron.isErr()) return invalid(cron.error);
    const next = nextCronRun(cron.value, zone, now);
    if (next === undefined) return invalid(`${input.cron} never runs.`);
    return ok({
      kind: "cron",
      cron: cron.value,
      localAt: null,
      nextRunAt: next,
    });
  }
  const at = input.at ?? "";
  const parsed = parseLocalTime(at, zone);
  if (parsed.isErr()) return invalid(parsed.error);
  if (parsed.value.getTime() <= now.getTime()) {
    return invalid(
      `${at} is in the past. It is now ${formatZoned(now, zone)} in ${zone}.`,
    );
  }
  if (parsed.value.getTime() - now.getTime() > TIMER_AHEAD_MAX_MS) {
    return invalid(`${at} is more than 5 years ahead.`);
  }
  return ok({ kind: "once", cron: null, localAt: at, nextRunAt: parsed.value });
}

export function describeSchedule(
  timer: Pick<TimerRow, "kind" | "cron" | "localAt">,
  zone: string,
): string {
  return timer.kind === "cron"
    ? `cron ${timer.cron ?? ""} (${zone})`
    : `once at ${timer.localAt ?? ""} (${zone})`;
}

function wakeText(
  row: TimerRow,
  zone: string,
  now: Date,
  startedAt: Date,
): string {
  const dueAt = row.nextRunAt;
  const lateBy = now.getTime() - dueAt.getTime();
  const schedule = `Schedule: ${describeSchedule(row, zone)}.`;
  let status: string;
  if (lateBy <= TIMER_LATE_AFTER_MS) {
    status = `Due ${formatZoned(dueAt, zone)}. ${schedule}`;
  } else {
    const reason =
      dueAt.getTime() < startedAt.getTime()
        ? ", while the app was not running"
        : "";
    const missed =
      row.kind === "cron" && row.cron !== null
        ? countCronRuns(row.cron, zone, dueAt, now)
        : 0;
    const missedText =
      missed === 0
        ? ""
        : missed >= MISSED_RUNS_MAX
          ? ` At least ${String(MISSED_RUNS_MAX)} more runs were missed.`
          : ` ${String(missed)} more ${missed === 1 ? "run was" : "runs were"} missed.`;
    status = `Late: it was due ${formatZoned(dueAt, zone)}, ${formatDuration(lateBy)} ago${reason}.${missedText} ${schedule} Decide whether to act on it now.`;
  }
  return [
    `[${formatZoned(now, zone)}]`,
    `[timer ${row.id}] ${status}`,
    row.note,
  ].join("\n");
}

function toDto(row: TimerRow, zone: string): TimerDto {
  return {
    id: row.id,
    note: row.note,
    kind: row.kind,
    cron: row.cron,
    localAt: row.localAt,
    nextRunAt: row.nextRunAt,
    timeZone: zone,
    createdAt: row.createdAt,
  };
}
