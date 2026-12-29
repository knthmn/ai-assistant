import { Parser } from "htmlparser2";
import * as z from "zod";

import {
  ClientError,
  type CalendarClient,
  type CalendarEvent,
  type CheckedEvent,
  type CreateClient,
} from "./contracts";
import { nextQuery, outlookApi, pageQuery, segment } from "./outlookApi";
import { availability } from "./outlookCalendarAvailability";
import {
  eventTimes,
  graphTime,
  readTime,
  timeRange,
} from "./outlookCalendarTime";

const id = z.object({ id: z.string().min(1) });
const page = z.object({ "@odata.nextLink": z.string().optional() });
const calendars = page.extend({
  value: z.array(id.extend({ name: z.string() })),
});
const person = z.object({
  emailAddress: z.object({
    address: z.string().trim().min(1),
    name: z.string().nullish(),
  }),
});
const attendee = person.extend({
  type: z.enum(["required", "optional", "resource"]),
});
const meeting = id.extend({
  attendees: z.array(attendee),
  organizer: person.nullish(),
  type: z.enum(["singleInstance", "seriesMaster", "occurrence", "exception"]),
  seriesMasterId: z.string().min(1).nullish(),
  isAllDay: z.boolean(),
  originalStartTimeZone: z.string().nullish(),
  originalEndTimeZone: z.string().nullish(),
  body: z.object({ contentType: z.string(), content: z.string() }).nullish(),
});
const event = meeting.extend({
  subject: z.string().nullish(),
  location: z.object({ displayName: z.string().nullish() }).nullish(),
  start: graphTime,
  end: graphTime,
  webLink: z.string().nullish(),
});
const events = page.extend({ value: z.array(event) });
const participants = z.object({
  attendees: z.array(attendee),
  "attendees@odata.nextLink": z.never().optional(),
  "attendees@odata.count": z.int().optional(),
  isOrganizer: z.boolean(),
});
const checked = meeting.extend(participants.shape).extend({
  "@odata.etag": z.string().regex(/^(?:W\/)?"[!#-~]+"$/u),
  responseRequested: z.boolean(),
  isOnlineMeeting: z.boolean(),
  onlineMeeting: z.object({ joinUrl: z.string().nullish() }).nullish(),
  onlineMeetingUrl: z.string().nullish(),
});
export type OutlookEventData = z.output<typeof checked>;
const master = checked.extend({
  type: z.literal("seriesMaster"),
  exceptionOccurrences: z.array(participants),
  "exceptionOccurrences@odata.nextLink": z.never().optional(),
  "exceptionOccurrences@odata.count": z.int().optional(),
  "@odata.nextLink": z.never().optional(),
});
function cannotVerify(): never {
  throw new ClientError(
    "Cannot verify all guests or the current event version. Check the event in Outlook.",
  );
}
function collectGuests(
  guests: Set<string>,
  meeting: z.output<typeof participants>,
) {
  const count = meeting["attendees@odata.count"];
  if (count !== undefined && count !== meeting.attendees.length) cannotVerify();
  if (meeting.isOrganizer)
    for (const a of meeting.attendees) guests.add(a.emailAddress.address);
}
const seriesQuery = {
  $select:
    "id,type,isOrganizer,organizer,attendees,isAllDay,originalStartTimeZone,originalEndTimeZone,body,isOnlineMeeting,onlineMeeting,onlineMeetingUrl,responseRequested,exceptionOccurrences",
  $expand: "exceptionOccurrences",
};

function parse(raw: z.output<typeof event>): CalendarEvent {
  return {
    id: raw.id,
    title: raw.subject ?? "",
    description: raw.body?.content ?? "",
    location: raw.location?.displayName ?? "",
    start: readTime(raw.start, raw.isAllDay, raw.originalStartTimeZone),
    end: readTime(raw.end, raw.isAllDay, raw.originalEndTimeZone),
    link: raw.webLink ?? "",
    attendees: raw.attendees
      .filter((a) => a.type !== "resource")
      .map((a) => a.emailAddress.address),
    rooms: raw.attendees
      .filter((a) => a.type === "resource")
      .map((a) => a.emailAddress.address),
    ...(raw.organizer ? { organizer: raw.organizer.emailAddress.address } : {}),
    recurring: raw.type !== "singleInstance",
    ...(raw.seriesMasterId ? { seriesId: raw.seriesMasterId } : {}),
  };
}

function calendarPath(calendar: string) {
  return calendar === "primary"
    ? "/calendar"
    : `/calendars/${segment(calendar)}`;
}
function eventPath(calendar: string, eventId: string) {
  return `${calendarPath(calendar)}/events/${segment(eventId)}`;
}
function checkedData(previous: CheckedEvent) {
  if (!previous.outlook)
    throw new ClientError("Check the event in Outlook first.");
  return previous.outlook;
}
function replaceGuests(
  raw: OutlookEventData | undefined,
  guests: string[],
  account: string,
) {
  const add = new Map(guests.map((email) => [email.toLowerCase(), email]));
  const organizer = raw?.organizer?.emailAddress.address.toLowerCase();
  if (organizer) add.delete(organizer);
  const retain =
    raw?.attendees.filter(({ emailAddress, type }) => {
      const key = emailAddress.address.toLowerCase();
      const retained = add.delete(key);
      return (
        retained ||
        type === "resource" ||
        key === account.toLowerCase() ||
        key === organizer
      );
    }) ?? [];
  return [
    ...retain,
    ...Array.from(add.values(), (address) => ({
      emailAddress: { address },
      type: "required",
    })),
  ];
}

function descriptionBody(description: string, raw?: OutlookEventData) {
  const url = raw?.onlineMeeting?.joinUrl ?? raw?.onlineMeetingUrl;
  if (!raw?.isOnlineMeeting && !url)
    return { contentType: "text", content: description };
  const body = raw?.body;
  const unsafe = new ClientError(
    "Cannot preserve the online meeting details. Change the description in Outlook.",
  );
  if (!body?.content) throw unsafe;
  const { content, contentType } = body;
  if (contentType.toLowerCase() === "text") {
    const separator = content.search(/_{10,}/u);
    const link = url ? content.indexOf(url) : -1;
    const start = [separator, link]
      .filter((index) => index >= 0)
      .sort((a, b) => a - b)[0];
    if (start === undefined) throw unsafe;
    return { contentType, content: `${description}\n${content.slice(start)}` };
  }
  if (contentType.toLowerCase() !== "html") throw unsafe;
  let prefixEnd = 0;
  let start: number | undefined;
  const wrappers: string[] = [];
  const parser = new Parser({
    onopentag(name, attrs) {
      if (start !== undefined) return;
      if (name === "body") prefixEnd = parser.endIndex + 1;
      const href = attrs["href"];
      if (
        attrs["class"]?.split(/\s+/u).includes("me-email-body") ||
        (href &&
          (href === url ||
            /^https:\/\/teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join|meet)\//iu.test(
              href,
            )))
      )
        start = parser.startIndex;
      else
        wrappers.push(
          name === "html" || name === "body"
            ? ""
            : content.slice(parser.startIndex, parser.endIndex + 1),
        );
    },
    onclosetag() {
      if (start === undefined) wrappers.pop();
    },
    ontext(text) {
      if (/_{10,}/u.test(text) || (url && text.includes(url)))
        start ??= parser.startIndex;
    },
  });
  parser.end(content);
  if (start === undefined || start < prefixEnd) throw unsafe;
  const escaped = description
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll(/\r?\n/gu, "<br>");
  return {
    contentType,
    content: `${content.slice(0, prefixEnd)}<div>${escaped}</div>${wrappers.join("")}${content.slice(start)}`,
  };
}

export const createOutlookCalendar: CreateClient<CalendarClient> = (
  request,
  account,
) => {
  const call = outlookApi(request);
  return {
    async list({ calendar, eventId, limit, pageToken, start, end, query }) {
      const paging = { $top: limit ?? 25, ...pageQuery(pageToken) };
      if (!calendar) {
        if (eventId || query || start || end)
          throw new ClientError("Choose a calendar, such as primary.");
        const result = await call("/calendars", calendars, { query: paging });
        const next = nextQuery(result["@odata.nextLink"], "/calendars");
        return { calendars: result.value, ...(next ? { next } : {}) };
      }
      const headers = { Prefer: 'outlook.body-content-type="text"' };
      if (eventId)
        return {
          events: [
            parse(await call(eventPath(calendar, eventId), event, { headers })),
          ],
        };
      const path = `${calendarPath(calendar)}/calendarView`;
      const range = timeRange(
        start ?? new URLSearchParams(pageToken).get("start") ?? undefined,
        end,
      );
      const result = await call(path, events, {
        headers,
        query: {
          ...paging,
          startDateTime: range.start,
          endDateTime: range.end,
          $filter: query
            ? `contains(subject,'${query.replaceAll("'", "''")}')`
            : undefined,
        },
      });
      const next = nextQuery(result["@odata.nextLink"], path);
      return {
        events: result.value.map(parse),
        range,
        ...(next
          ? { next: `${next}&start=${encodeURIComponent(range.start)}` }
          : {}),
      };
    },
    availability: availability(call, account, calendarPath),
    async check({ calendar, eventId, series }, _account, action) {
      let raw = await call(
        eventPath(calendar, eventId),
        checked.catch(cannotVerify),
      );
      if (
        raw.id !== eventId ||
        (raw.type === "singleInstance" && raw.seriesMasterId)
      )
        cannotVerify();
      if (raw.type !== "singleInstance" && series === undefined)
        throw new ClientError(
          "Choose series: true for the whole series or false for this occurrence.",
        );
      if (raw.type === "seriesMaster" && series === false)
        throw new ClientError("Supply an occurrence ID from calendar_list.");
      const guests = new Set<string>();
      collectGuests(guests, raw);
      if (raw.type !== "singleInstance" && series) {
        const masterId =
          raw.type === "seriesMaster" ? raw.id : raw.seriesMasterId;
        if (!masterId) cannotVerify();
        if (action === "change") {
          const full = await call(
            eventPath(calendar, masterId),
            master.catch(cannotVerify),
            { query: seriesQuery },
          );
          const count = full["exceptionOccurrences@odata.count"];
          if (
            full.id !== masterId ||
            full.isOrganizer !== raw.isOrganizer ||
            (count !== undefined &&
              count !== full.exceptionOccurrences.length) ||
            (raw.type === "seriesMaster" &&
              raw["@odata.etag"] !== full["@odata.etag"])
          )
            cannotVerify();
          collectGuests(guests, full);
          for (const exception of full.exceptionOccurrences) {
            if (exception.isOrganizer !== full.isOrganizer) cannotVerify();
            collectGuests(guests, exception);
          }
          raw = full;
        } else if (raw.type !== "seriesMaster") {
          raw = await call(
            eventPath(calendar, masterId),
            checked.catch(cannotVerify),
          );
          if (raw.type !== "seriesMaster" || raw.id !== masterId)
            cannotVerify();
        }
      }
      const organizer = raw.organizer?.emailAddress.address;
      if (!raw.isOrganizer) {
        if (!organizer) cannotVerify();
        guests.add(organizer);
      }
      return {
        id: raw.id,
        etag: raw["@odata.etag"],
        guests: [...guests],
        ...(organizer ? { organizer } : {}),
        outlook: raw,
      };
    },
    async save(calendar, changes, previous) {
      if (!previous && (!changes.title || !changes.start || !changes.end))
        throw new ClientError("Supply a title, start and end.");
      const raw = previous ? checkedData(previous) : undefined;
      if (raw && !raw.isOrganizer)
        throw new ClientError(
          "Only the organizer can change this event. Use calendar_respond to answer the invitation.",
        );
      const path = previous
        ? eventPath(calendar, previous.id)
        : `${calendarPath(calendar)}/events`;
      const result = await call(path, id, {
        method: previous ? "PATCH" : "POST",
        ...(previous ? { etag: previous.etag } : {}),
        body: {
          subject: changes.title,
          body:
            changes.description === undefined
              ? undefined
              : descriptionBody(changes.description, raw),
          location:
            changes.location === undefined
              ? undefined
              : { displayName: changes.location },
          ...eventTimes(changes, raw),
          attendees: changes.guests
            ? replaceGuests(raw, changes.guests, account.name)
            : undefined,
        },
      });
      const recipients = [
        ...new Set([...(previous?.guests ?? []), ...(changes.guests ?? [])]),
      ];
      return previous
        ? { id: result.id, mayNotify: recipients }
        : { id: result.id, notified: recipients };
    },
    async delete(calendar, previous) {
      await call(eventPath(calendar, previous.id), z.null(), {
        method: "DELETE",
        etag: previous.etag,
      });
      return { id: previous.id, mayNotify: previous.guests };
    },
    async respond(calendar, previous, response) {
      const raw = checkedData(previous);
      if (raw.isOrganizer)
        throw new ClientError("Choose an invitation for this account.");
      const action = {
        accepted: "accept",
        declined: "decline",
        tentative: "tentativelyAccept",
      }[response];
      await call(`${eventPath(calendar, previous.id)}/${action}`, z.null(), {
        method: "POST",
        etag: previous.etag,
        body: { sendResponse: raw.responseRequested },
      });
      return {
        id: previous.id,
        notified:
          raw.responseRequested && previous.organizer
            ? [previous.organizer]
            : [],
      };
    },
  };
};
