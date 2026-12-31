import { describe, expect, it } from "vite-plus/test";

import { ClientError, type ProviderRequest } from "./contracts";
import { createOutlookCalendar } from "./outlookCalendar";

const name = "sign-in@example.com";
const organizer = "mail@example.com";
const friend = "guest@example.org";
const room = "room@example.com";
const target = { calendar: "primary", eventId: "event" };
const etag = 'W/"test+version="';
const interval = {
  start: { dateTime: "2026-06-20T14:30:00.0000000", timeZone: "UTC" },
  end: { dateTime: "2026-06-20T15:00:00.0000000", timeZone: "UTC" },
};
const range = { start: "2026-06-20T14:30:00Z", end: "2026-06-20T15:00:00Z" };
const event = {
  id: "event",
  "@odata.etag": etag,
  type: "singleInstance",
  isOrganizer: true,
  organizer: { emailAddress: { address: organizer } },
  attendees: [],
  responseRequested: true,
  originalStartTimeZone: "Eastern Standard Time",
  originalEndTimeZone: "Eastern Standard Time",
  subject: "Check in",
  isAllDay: false,
  isOnlineMeeting: false,
  ...interval,
};
const invitation = { ...event, isOrganizer: false };
const occurrence = { ...event, type: "occurrence", seriesMasterId: "master" };
const master = {
  ...event,
  type: "seriesMaster",
  id: "master",
  "@odata.etag": 'W/"master"',
};
function attendee(address: string, type = "required") {
  return { emailAddress: { address }, type };
}
function setup(responses: unknown[], personal = false) {
  const calls: { method: string; url: URL; headers: Headers; body: unknown }[] =
    [];
  const request: ProviderRequest = ({ method, url, headers, body }) => {
    calls.push({
      method,
      url: new URL(url),
      headers: new Headers(headers),
      body:
        typeof body === "string" ? (JSON.parse(body) as unknown) : undefined,
    });
    const response = responses.shift();
    if (response === undefined) throw new Error("Unexpected Graph call");
    return Promise.resolve(
      response instanceof Response ? response : Response.json(response),
    );
  };
  return {
    calls,
    calendar: createOutlookCalendar(request, { name, personal }),
  };
}

describe("Outlook calendar", () => {
  it("lists calendars and reads individual all-day events", async () => {
    const row = { id: "team", name: "Team" };
    const { calendar, calls } = setup([
      { value: [{ ...row, other: true }] },
      {
        ...event,
        isAllDay: true,
        start: { dateTime: "2026-06-20T04:00:00", timeZone: "UTC" },
        end: { dateTime: "2026-06-21T04:00:00", timeZone: "UTC" },
      },
    ]);
    expect(await calendar.list({})).toEqual({ calendars: [row] });
    expect(
      await calendar.list({ calendar: "team", eventId: "event" }),
    ).toMatchObject({ events: [{ start: "2026-06-20", end: "2026-06-21" }] });
    expect(calls[1]?.url.pathname).toBe("/v1.0/me/calendars/team/events/event");
  });
  it("keeps the 30-day range and literal title filter across pages", async () => {
    const { calendar, calls } = setup([
      {
        value: [
          {
            ...occurrence,
            attendees: [attendee(room, "resource"), attendee(friend)],
          },
        ],
        "@odata.nextLink":
          "https://graph.microsoft.com/v1.0/me/calendar/calendarView?$skiptoken=second&$filter=other&secret=no",
      },
      { value: [] },
    ]);
    const query = "A's";
    const first = await calendar.list({ calendar: "primary", query });
    expect(first.events).toMatchObject([
      {
        ...range,
        seriesId: "master",
        recurring: true,
        title: "Check in",
        attendees: [friend],
        rooms: [room],
      },
    ]);
    if (!first.range || !first.next) throw new Error("Missing range or next");
    expect(Date.parse(first.range.end) - Date.parse(first.range.start)).toBe(
      30 * 86400000,
    );
    expect(first.next).not.toContain("secret");
    const second = await calendar.list({
      calendar: "primary",
      query,
      pageToken: first.next,
    });
    expect(second.range).toEqual(first.range);
    const page = calls[1];
    expect(page?.url.pathname).toBe("/v1.0/me/calendar/calendarView");
    expect(page?.url.searchParams.get("$filter")).toBe(
      "contains(subject,'A''s')",
    );
    expect(page?.url.searchParams.get("$skiptoken")).toBe("second");
    expect(page?.url.searchParams.has("secret")).toBe(false);
    expect(page?.headers.get("prefer")).toContain('IdType="ImmutableId"');
  });
  it("uses all calendarView pages for a personal calendar, and never reports others as free", async () => {
    const busy = { ...interval, isCancelled: false, showAs: "busy" };
    const { calendar, calls } = setup(
      [
        {
          value: [
            { ...busy, showAs: "free" },
            { ...busy, isCancelled: true },
          ],
          "@odata.nextLink": "?$skip=2",
        },
        { value: [busy] },
      ],
      true,
    );
    expect(
      await calendar.availability({ calendars: [name, friend], ...range }),
    ).toEqual({
      [name]: { busy: [range], unavailable: false },
      [friend]: { busy: [], unavailable: true },
    });
    expect(calls.map((c) => c.url.pathname)).toEqual([
      "/v1.0/me/calendar/calendarView",
      "/v1.0/me/calendar/calendarView",
    ]);
    expect(calls[1]?.url.searchParams.get("$skip")).toBe("2");
  });
  it("batches work addresses, leaving schedules with errors or no data unknown", async () => {
    const addresses = Array.from(
      { length: 21 },
      (_, i) => `guest${String(i)}@example.com`,
    );
    const { calendar, calls } = setup([
      {
        value: [
          {
            scheduleId: addresses[0],
            scheduleItems: [{ ...interval, status: "tentative" }],
          },
          {
            scheduleId: addresses[1],
            scheduleItems: [],
            error: { message: "private" },
          },
        ],
      },
      { value: [] },
    ]);
    const result = await calendar.availability({
      calendars: addresses,
      ...range,
    });
    expect(result["guest0@example.com"]).toEqual({
      busy: [range],
      unavailable: false,
    });
    expect(result["guest1@example.com"]?.unavailable).toBe(true);
    expect(result["guest20@example.com"]?.unavailable).toBe(true);
    expect(calls.map((c) => c.url.pathname)).toEqual([
      "/v1.0/me/calendar/getSchedule",
      "/v1.0/me/calendar/getSchedule",
    ]);
    expect(calls[1]?.body).toEqual({
      schedules: [addresses[20]],
      startTime: { dateTime: "2026-06-20T14:30:00", timeZone: "UTC" },
      endTime: { dateTime: "2026-06-20T15:00:00", timeZone: "UTC" },
    });
  });
  it("creates all-day events with an exclusive midnight end and required guests", async () => {
    const { calendar, calls } = setup([{ id: "created" }]);
    await expect(
      calendar.save("primary", {
        title: "Away",
        start: "2026-06-01",
        end: "2026-06-02",
        guests: [friend],
      }),
    ).resolves.toEqual({ id: "created", notified: [friend] });
    expect(calls[0]?.body).toEqual({
      subject: "Away",
      start: { dateTime: "2026-06-01T00:00:00", timeZone: "UTC" },
      end: { dateTime: "2026-06-02T00:00:00", timeZone: "UTC" },
      isAllDay: true,
      attendees: [attendee(friend)],
    });
  });
  it("retains rooms and optional attendees, and counts removed guests", async () => {
    const attendees = [
      attendee(friend),
      attendee(room, "resource"),
      attendee("optional@example.org", "optional"),
      attendee(organizer),
    ];
    const { calendar, calls } = setup([{ ...event, attendees }, event]);
    const previous = await calendar.check(target, name, "change");
    expect(previous.guests).toContain(friend);
    const result = await calendar.save(
      "primary",
      { guests: ["OPTIONAL@example.org"] },
      previous,
    );
    expect(result.mayNotify).toContain(friend);
    expect(result.notified).toBeUndefined();
    expect(calls[1]?.body).toEqual({ attendees: attendees.slice(1) });
    expect(calls[1]?.headers.get("If-Match")).toBe(etag);
  });
  it("retains the meeting blob, escaping replacement text", async () => {
    const joinUrl = "https://meeting.example.com/join";
    const blob = `<div class="me-email-body"><span>Meeting</span><a href="${joinUrl}">Join</a></div>`;
    const { calendar, calls } = setup([
      {
        ...event,
        isOnlineMeeting: true,
        onlineMeeting: { joinUrl },
        body: {
          contentType: "html",
          content: `<html><body><p>Old</p>${blob}</body></html>`,
        },
      },
      event,
    ]);
    const previous = await calendar.check(target, name, "change");
    const description = 'New </div><img src="x">\r\n&copy;\nNext';
    await calendar.save("primary", { description }, previous);
    expect(calls[1]?.body).toEqual({
      body: {
        contentType: "html",
        content: `<html><body><div>New &lt;/div&gt;&lt;img src="x"&gt;<br>&amp;copy;<br>Next</div>${blob}</body></html>`,
      },
    });
  });
  it("refuses guest edits but marks even a private invitation for Send before deleting the copy", async () => {
    const { calendar, calls } = setup([
      invitation,
      new Response(null, { status: 204 }),
    ]);
    const previous = await calendar.check(target, name, "change");
    expect(previous.guests).toEqual([organizer]);
    await expect(
      calendar.save("primary", { title: "No" }, previous),
    ).rejects.toThrow("calendar_respond");
    expect(await calendar.delete("primary", previous)).toEqual({
      id: previous.id,
      mayNotify: [organizer],
    });
    expect(calls.map((c) => c.method)).toEqual(["GET", "DELETE"]);
    expect(calls[1]?.headers.get("If-Match")).toBe(etag);
  });
  it.each([
    ["accepted", "accept", true],
    ["tentative", "tentativelyAccept", true],
    ["declined", "decline", false],
  ] as const)(
    "sends %s only if requested",
    async (response, action, responseRequested) => {
      const { calendar, calls } = setup([
        { ...invitation, responseRequested },
        new Response(null, { status: 202 }),
      ]);
      const previous = await calendar.check(target, name, "respond");
      const result = await calendar.respond("primary", previous, response);
      expect(calls[1]?.url.pathname).toBe(
        `/v1.0/me/calendar/events/event/${action}`,
      );
      expect(calls[1]?.body).toEqual({ sendResponse: responseRequested });
      expect(calls[1]?.headers.get("If-Match")).toBe(etag);
      expect(result.notified).toEqual(responseRequested ? [organizer] : []);
    },
  );
  it("includes exception-only guests and preserves the original zone across DST", async () => {
    const { calendar, calls } = setup([
      occurrence,
      {
        ...master,
        exceptionOccurrences: [
          { isOrganizer: true, attendees: [attendee(friend)] },
        ],
      },
      master,
    ]);
    const previous = await calendar.check(
      { ...target, series: true },
      name,
      "change",
    );
    expect(previous.guests).toEqual([friend]);
    expect(calls[1]?.url.searchParams.get("$expand")).toBe(
      "exceptionOccurrences",
    );
    await calendar.save("primary", { ...range, guests: [] }, previous);
    expect(calls[2]?.url.pathname).toBe("/v1.0/me/calendar/events/master");
    expect(calls[2]?.headers.get("If-Match")).toBe(master["@odata.etag"]);
    expect(calls[2]?.body).toMatchObject({
      start: {
        dateTime: "2026-06-20T10:30:00",
        timeZone: "Eastern Standard Time",
      },
      end: {
        dateTime: "2026-06-20T11:00:00",
        timeZone: "Eastern Standard Time",
      },
    });
  });
  it.each([
    {},
    { exceptionOccurrences: [{ isOrganizer: true }] },
    { exceptionOccurrences: [], "exceptionOccurrences@odata.count": 1 },
    {
      exceptionOccurrences: [
        {
          isOrganizer: true,
          attendees: [],
          "attendees@odata.nextLink": "?more",
        },
      ],
    },
    {
      exceptionOccurrences: [],
      "exceptionOccurrences@odata.nextLink": "?more",
    },
  ])("does not trust incomplete series details", async (incomplete) => {
    const { calendar } = setup([occurrence, { ...master, ...incomplete }]);
    await expect(
      calendar.check({ ...target, series: true }, name, "change"),
    ).rejects.toThrow();
  });
  it("requires a series choice and does not fall back to UTC for a custom zone", async () => {
    const { calendar, calls } = setup([
      occurrence,
      { ...occurrence, originalStartTimeZone: "tzone://Microsoft/Custom" },
    ]);
    await expect(calendar.check(target, name, "change")).rejects.toThrow(
      "series",
    );
    const previous = await calendar.check(
      { ...target, series: false },
      name,
      "change",
    );
    await expect(calendar.save("primary", range, previous)).rejects.toThrow(
      "time zone",
    );
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET"]);
  });
  it("checks the original occurrence too, and conditions a series deletion on the master", async () => {
    const { calendar, calls } = setup([
      { ...occurrence, type: "exception", attendees: [attendee(friend)] },
      { ...master, exceptionOccurrences: [] },
      new Response(null, { status: 204 }),
    ]);
    const previous = await calendar.check(
      { ...target, series: true },
      name,
      "change",
    );
    expect(previous.guests).toEqual([friend]);
    await calendar.delete("primary", previous);
    expect(calls[2]?.url.pathname).toBe("/v1.0/me/calendar/events/master");
    expect(calls[2]?.headers.get("If-Match")).toBe(master["@odata.etag"]);
  });
  it("does not change a series if the master changed during the guest check", async () => {
    const { calendar, calls } = setup([
      master,
      { ...master, "@odata.etag": etag, exceptionOccurrences: [] },
    ]);
    await expect(
      calendar.check(
        { ...target, eventId: "master", series: true },
        name,
        "change",
      ),
    ).rejects.toThrow("verify");
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET"]);
  });
  it("refuses to discard an unrecognized online meeting body", async () => {
    const { calendar, calls } = setup([
      {
        ...event,
        isOnlineMeeting: true,
        body: { content: "Unknown", contentType: "html" },
      },
    ]);
    const previous = await calendar.check(target, name, "change");
    await expect(
      calendar.save("primary", { description: "New" }, previous),
    ).rejects.toThrow("preserve");
    expect(calls).toHaveLength(1);
  });
  it("refuses wildcard tags and never retries stale edits", async () => {
    const { calendar, calls } = setup([
      { ...event, "@odata.etag": "*" },
      event,
      new Response(null, { status: 412 }),
    ]);
    await expect(calendar.check(target, name, "change")).rejects.toThrow();
    const previous = await calendar.check(target, name, "change");
    await expect(
      calendar.save("primary", { title: "Change" }, previous),
    ).rejects.toBeInstanceOf(ClientError);
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET", "PATCH"]);
    expect(calls[2]?.headers.get("If-Match")).toBe(etag);
  });
});
