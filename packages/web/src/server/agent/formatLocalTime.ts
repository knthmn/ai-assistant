import { formatZoned, userTimeZone } from "@/server/timers/schedule";

export function formatLocalTime(date: Date): string {
  return formatZoned(date, userTimeZone());
}
