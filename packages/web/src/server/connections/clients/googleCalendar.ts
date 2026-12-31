import * as z from "zod";

import {
  ClientError,
  type CalendarClient,
  type CalendarEvent,
  type CreateClient,
  type Changes,
  type CheckedEvent,
} from "./contracts";
import { googleApi, segment } from "./googleApi";

const time = z
  .object({ date: z.string().optional(), dateTime: z.string().optional() })
  .transform((t) => t.date ?? t.dateTime ?? "");
const id = z.object({ id: z.string().min(1) });
const event = id.extend({
  status: z.string().optional(),
  summary: z.string().default(""),
  description: z.string().default(""),
  location: z.string().default(""),
  start: time.optional(),
  end: time.optional(),
  htmlLink: z.string().default(""),
  recurringEventId: z.string().optional(),
  iCalUID: z.string().optional(),
  organizer: z
    .object({ email: z.string().optional(), self: z.boolean().optional() })
    .optional(),
  guestsCanSeeOtherGuests: z.boolean().optional(),
  recurrence: z.array(z.string()).optional(),
  etag: z.string().optional(),
  attendeesOmitted: z.boolean().optional(),
  attendees: z
    .array(
      z.object({
        email: z.string().min(1),
        resource: z.boolean().optional(),
        optional: z.boolean().optional(),
        responseStatus: z.string().optional(),
        comment: z.string().optional(),
        additionalGuests: z.number().optional(),
        displayName: z.string().optional(),
      }),
    )
    .default([]),
});
function parse(raw: z.output<typeof event>): CalendarEvent {
  return {
    id: raw.id,
    title: raw.summary,
    description: raw.description,
    location: raw.location,
    start: raw.start ?? "",
    end: raw.end ?? "",
    link: raw.htmlLink,
    attendees: raw.attendees.filter((a) => !a.resource).map((a) => a.email),
    rooms: raw.attendees.filter((a) => a.resource).map((a) => a.email),
    ...(raw.organizer?.email ? { organizer: raw.organizer.email } : {}),
    ...(raw.status === "cancelled" ? { cancelled: true } : {}),
    recurring: !!(raw.recurringEventId || raw.recurrence),
    ...(raw.recurringEventId ? { seriesId: raw.recurringEventId } : {}),
  };
}
function events(calendar: string) {
  return `calendars/${segment(calendar)}/events`;
}
function timestamp(value: string, edit: boolean) {
  return value.includes("T")
    ? { dateTime: value, ...(edit ? { date: null } : {}) }
    : { date: value, ...(edit ? { dateTime: null, timeZone: null } : {}) };
}
function patch(changes: Changes, previous?: CheckedEvent) {
  const guests = new Map(
    changes.guests?.map((email) => [email.toLowerCase(), email]),
  );
  const keep =
    previous?.attendees?.filter((a) => {
      const key = a.email.toLowerCase();
      const retained = guests.delete(key);
      return a.resource || key === previous.self?.toLowerCase() || retained;
    }) ?? [];
  return {
    summary: changes.title,
    description: changes.description,
    location: changes.location,
    start: changes.start ? timestamp(changes.start, !!previous) : undefined,
    end: changes.end ? timestamp(changes.end, !!previous) : undefined,
    attendees: changes.guests
      ? [...keep, ...Array.from(guests.values(), (email) => ({ email }))]
      : undefined,
  };
}
function participants(raw: z.output<typeof event>, account: string) {
  const me = account.toLowerCase();
  const organizer = raw.organizer?.email;
  if (
    raw.attendeesOmitted ||
    (raw.guestsCanSeeOtherGuests === false &&
      organizer?.toLowerCase() !== me &&
      !raw.organizer?.self)
  )
    throw new ClientError(
      "Cannot verify all guests. Check the event in Calendar.",
    );
  const users = raw.attendees.filter((a) => !a.resource);
  const self = users.find((a) => a.email.toLowerCase() === me);
  const guests = users.filter((a) => a !== self).map((a) => a.email);
  if (
    organizer &&
    organizer.toLowerCase() !== me &&
    !raw.organizer?.self &&
    !guests.includes(organizer)
  )
    guests.push(organizer);
  return guests;
}
const busy = z.object({
  calendars: z.record(
    z.string(),
    z.object({
      busy: z
        .array(z.object({ start: z.string(), end: z.string() }))
        .default([]),
      errors: z.array(z.unknown()).default([]),
    }),
  ),
});
export const createGoogleCalendar: CreateClient<CalendarClient> = (request) => {
  const call = googleApi(request, "https://www.googleapis.com/calendar/v3/");
  function get(calendar: string, eventId: string) {
    return call(`${events(calendar)}/${segment(eventId)}`, event);
  }
  async function active(calendar: string, eventId: string) {
    const raw = await get(calendar, eventId);
    if (raw.status === "cancelled")
      throw new ClientError("This event was already deleted.");
    return raw;
  }
  return {
    async list({ calendar, eventId, limit, pageToken, start, end, query }) {
      const page = { maxResults: limit ?? 25, pageToken };
      if (!calendar) {
        if (eventId || query || start || end)
          throw new ClientError("Choose a calendar, such as primary.");
        const result = await call(
          "users/me/calendarList",
          z.object({
            items: z.array(id.extend({ summary: z.string() })).default([]),
            nextPageToken: z.string().optional(),
          }),
          { query: page },
        );
        return {
          calendars: result.items.map((c) => ({ id: c.id, name: c.summary })),
          ...(result.nextPageToken ? { next: result.nextPageToken } : {}),
        };
      }
      if (eventId) return { events: [parse(await get(calendar, eventId))] };
      const result = await call(
        events(calendar),
        z.object({
          items: z.array(event).default([]),
          nextPageToken: z.string().optional(),
        }),
        {
          query: {
            ...page,
            timeMin: start,
            timeMax: end,
            q: query,
            singleEvents: "true",
            orderBy: "startTime",
          },
        },
      );
      return {
        ...(result.nextPageToken ? { next: result.nextPageToken } : {}),
        events: result.items.map(parse),
      };
    },
    async availability({ start, end, calendars }) {
      const result = await call("freeBusy", busy, {
        method: "POST",
        body: {
          timeMin: start,
          timeMax: end,
          items: calendars.map((id) => ({ id })),
        },
      });
      return Object.fromEntries(
        Object.entries(result.calendars).map(([key, value]) => [
          key,
          { busy: value.busy, unavailable: value.errors.length > 0 },
        ]),
      );
    },
    async check({ calendar, eventId, series }, account, action) {
      let raw = await active(calendar, eventId);
      if ((raw.recurrence || raw.recurringEventId) && series === undefined)
        throw new ClientError(
          "Choose series: true for the whole series or false for this occurrence.",
        );
      if (raw.recurrence && series === false)
        throw new ClientError("Supply an occurrence ID from calendar_list.");
      if (raw.recurringEventId && series)
        raw = await active(calendar, raw.recurringEventId);
      if (!raw.etag)
        throw new ClientError(
          "Cannot verify all guests. Check the event in Calendar.",
        );
      const guests = new Set(
        action === "respond" ? [] : participants(raw, account),
      );
      if (action === "change" && raw.recurrence && series) {
        if (!raw.iCalUID)
          throw new ClientError(
            "Cannot check the series. Choose an occurrence.",
          );
        const exceptions = await call(
          events(calendar),
          z.object({
            items: z.array(event).default([]),
            nextPageToken: z.string().optional(),
          }),
          {
            query: {
              iCalUID: raw.iCalUID,
              singleEvents: "false",
              maxResults: 2500,
              fields:
                "nextPageToken,items(id,recurringEventId,attendees,attendeesOmitted,organizer,guestsCanSeeOtherGuests)",
            },
          },
        );
        if (exceptions.nextPageToken)
          throw new ClientError(
            "Too many exceptions to verify. Choose an occurrence.",
          );
        for (const item of exceptions.items)
          if (item.recurringEventId === raw.id)
            for (const email of participants(item, account)) guests.add(email);
      }
      const self = raw.attendees.find(
        (a) => !a.resource && a.email.toLowerCase() === account.toLowerCase(),
      );
      return {
        id: raw.id,
        etag: raw.etag,
        guests: [...guests],
        attendees: raw.attendees,
        ...(raw.organizer?.email ? { organizer: raw.organizer.email } : {}),
        ...(self ? { self: self.email } : {}),
      };
    },
    async save(calendar, changes, previous) {
      if (!previous && (!changes.title || !changes.start || !changes.end))
        throw new ClientError("Supply a title, start and end.");
      const notified = [
        ...new Set([...(previous?.guests ?? []), ...(changes.guests ?? [])]),
      ];
      const path = previous
        ? `${events(calendar)}/${segment(previous.id)}`
        : events(calendar);
      const result = await call(path, id, {
        method: previous ? "PATCH" : "POST",
        ...(previous ? { etag: previous.etag } : {}),
        query: { sendUpdates: notified.length ? "all" : "none" },
        body: patch(changes, previous),
      });
      return { id: result.id, notified };
    },
    async delete(calendar, previous) {
      await call(`${events(calendar)}/${segment(previous.id)}`, z.null(), {
        method: "DELETE",
        etag: previous.etag,
        query: { sendUpdates: previous.guests.length ? "all" : "none" },
      });
      return { id: previous.id, notified: previous.guests };
    },
    async respond(calendar, previous, response) {
      if (!previous.self)
        throw new ClientError("Choose an invitation for this account.");
      const result = await call(
        `${events(calendar)}/${segment(previous.id)}`,
        id,
        {
          method: "PATCH",
          etag: previous.etag,
          query: { sendUpdates: "all" },
          body: {
            attendeesOmitted: true,
            attendees: [{ email: previous.self, responseStatus: response }],
          },
        },
      );
      return {
        id: result.id,
        notified: previous.organizer ? [previous.organizer] : [],
      };
    },
  };
};
