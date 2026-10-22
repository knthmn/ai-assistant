import { Cron } from "croner";
import { err, ok, type Result } from "neverthrow";

export const TIMER_MIN_INTERVAL_MS = 5 * 60_000;
export const MISSED_RUNS_MAX = 1000;
const INTERVAL_CHECK_RUNS = 20;
const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export function userTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function parseLocalTime(at: string, zone: string): Result<Date, string> {
  if (!LOCAL_TIME.test(at)) {
    return err(
      `${at} is not a local time. Give it as YYYY-MM-DDTHH:mm in the user's time zone, without seconds or offset, such as 2026-10-25T08:00.`,
    );
  }
  try {
    const zoned = Temporal.PlainDateTime.from(at, {
      overflow: "reject",
    }).toZonedDateTime(zone, { disambiguation: "compatible" });
    return ok(new Date(zoned.epochMilliseconds));
  } catch {
    return err(`${at} is not a valid date and time.`);
  }
}

export function parseCron(
  expression: string,
  zone: string,
  from: Date,
): Result<string, string> {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    return err(
      `${expression} is not a 5-field cron schedule. Give minute, hour, day of month, month and day of week, such as 0 8 * * 1-5.`,
    );
  }
  const normalized = fields.join(" ");
  let cron: Cron;
  try {
    cron = createCron(normalized, zone);
  } catch (error) {
    return err(
      `${expression} is not a valid cron schedule: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const runs = cron.nextRuns(INTERVAL_CHECK_RUNS, from);
  if (runs.length === 0) {
    return err(`${expression} never runs.`);
  }
  const tooClose = runs.some(
    (run, index) =>
      index > 0 &&
      run.getTime() - (runs[index - 1]?.getTime() ?? 0) < TIMER_MIN_INTERVAL_MS,
  );
  if (tooClose) {
    return err(
      `${expression} runs more often than every ${String(TIMER_MIN_INTERVAL_MS / 60_000)} minutes. Use a less frequent schedule.`,
    );
  }
  return ok(normalized);
}

export function nextCronRun(
  expression: string,
  zone: string,
  after: Date,
): Date | undefined {
  return createCron(expression, zone).nextRun(after) ?? undefined;
}

export function countCronRuns(
  expression: string,
  zone: string,
  after: Date,
  until: Date,
): number {
  const cron = createCron(expression, zone);
  let count = 0;
  let current: Date | null = cron.nextRun(after);
  while (
    current !== null &&
    current.getTime() <= until.getTime() &&
    count < MISSED_RUNS_MAX
  ) {
    count++;
    current = cron.nextRun(current);
  }
  return count;
}

export function formatZoned(date: Date, zone: string): string {
  const zoned = Temporal.Instant.fromEpochMilliseconds(
    date.getTime(),
  ).toZonedDateTimeISO(zone);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${zoned.toPlainDate().toString()} ${pad(zoned.hour)}:${pad(zoned.minute)} ${zoned.offset.slice(0, 6)}`;
}

export function formatDuration(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return "less than 1 min";
  const days = Math.floor(minutes / (24 * 60));
  const hours = Math.floor((minutes % (24 * 60)) / 60);
  const rest = minutes % 60;
  const parts = [
    ...(days > 0 ? [`${String(days)} d`] : []),
    ...(hours > 0 ? [`${String(hours)} h`] : []),
    ...(rest > 0 && days === 0 ? [`${String(rest)} min`] : []),
  ];
  return parts.join(" ");
}

function createCron(expression: string, zone: string): Cron {
  return new Cron(expression, { timezone: zone, paused: true });
}
