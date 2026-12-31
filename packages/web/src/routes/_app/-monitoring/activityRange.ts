import type { ActivityRange } from "@/definitions/activity.defn";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const rangeDurationMs: Record<ActivityRange, number> = {
  "1h": HOUR_MS,
  "24h": DAY_MS,
  "7d": 7 * DAY_MS,
  "30d": 30 * DAY_MS,
};

export function rangeStart(range: ActivityRange): Date {
  return new Date(Date.now() - rangeDurationMs[range]);
}
