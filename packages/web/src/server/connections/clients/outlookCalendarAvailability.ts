import * as z from "zod";

import { ClientError, type CalendarClient } from "./contracts";
import { nextQuery, pageQuery, type outlookApi } from "./outlookApi";
import {
  graphTime,
  readTime,
  timeRange,
  writeTime,
} from "./outlookCalendarTime";

const interval = z.object({ start: graphTime, end: graphTime });
const view = z.object({
  value: z.array(
    interval.extend({ isCancelled: z.boolean(), showAs: z.string() }),
  ),
  "@odata.nextLink": z.string().optional(),
});
const schedule = z.object({
  value: z.array(
    z.object({
      scheduleId: z.string(),
      error: z.unknown().optional(),
      scheduleItems: z.array(interval.extend({ status: z.string() })).nullish(),
    }),
  ),
});
type Availability = {
  busy: { start: string; end: string }[];
  unavailable: boolean;
};
function add(
  result: Availability,
  item: z.output<typeof interval>,
  status: string,
) {
  if (status === "free" || status === "workingElsewhere") return;
  if (status !== "tentative" && status !== "busy" && status !== "oof") {
    result.unavailable = true;
    return;
  }
  result.busy.push({ start: readTime(item.start), end: readTime(item.end) });
}

export function availability(
  call: ReturnType<typeof outlookApi>,
  account: { name: string; personal: boolean },
  calendarPath: (calendar: string) => string,
): CalendarClient["availability"] {
  return async ({ calendars, start, end }) => {
    const range = timeRange(start, end);
    const results = new Map<string, Availability>();
    const addresses: string[] = [];
    for (const calendar of new Set(calendars)) {
      const own = calendar.toLowerCase() === account.name.toLowerCase();
      const result: Availability = { busy: [], unavailable: false };
      results.set(calendar, result);
      if (!own && calendar.includes("@")) {
        result.unavailable = true;
        if (!account.personal) addresses.push(calendar);
        continue;
      }
      const path = `${calendarPath(own ? "primary" : calendar)}/calendarView`;
      let token: string | undefined;
      for (let i = 0; i < 10; i++) {
        try {
          const page = await call(path, view, {
            query: {
              $select: "start,end,showAs,isCancelled",
              $top: 1000,
              startDateTime: range.start,
              endDateTime: range.end,
              ...pageQuery(token),
            },
          });
          for (const item of page.value)
            if (!item.isCancelled) add(result, item, item.showAs);
          token = nextQuery(page["@odata.nextLink"], path);
          if (!token) break;
        } catch (error) {
          if (!(error instanceof ClientError && error.status === 404))
            throw error;
          result.unavailable = true;
          break;
        }
      }
      if (token) result.unavailable = true;
    }
    for (let i = 0; i < addresses.length; i += 20) {
      const schedules = addresses.slice(i, i + 20);
      const page = await call("/calendar/getSchedule", schedule, {
        method: "POST",
        body: {
          schedules,
          startTime: writeTime(range.start),
          endTime: writeTime(range.end),
        },
      });
      for (const address of schedules) {
        const info = page.value.find(
          (item) => item.scheduleId.toLowerCase() === address.toLowerCase(),
        );
        const result = results.get(address);
        if (!result || !info?.scheduleItems || info.error) continue;
        result.unavailable = false;
        for (const item of info.scheduleItems) add(result, item, item.status);
      }
    }
    return Object.fromEntries(results);
  };
}
