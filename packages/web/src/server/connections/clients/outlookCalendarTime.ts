import * as z from "zod";

import { ClientError, type Changes } from "./contracts";
import type { OutlookEventData } from "./outlookCalendar";

const windowsZones: Record<string, string> = {
  "Dateline Standard Time": "Etc/GMT+12",
  "UTC-11": "Etc/GMT+11",
  "Aleutian Standard Time": "America/Adak",
  "Hawaiian Standard Time": "Pacific/Honolulu",
  "Marquesas Standard Time": "Pacific/Marquesas",
  "Alaskan Standard Time": "America/Anchorage",
  "UTC-09": "Etc/GMT+9",
  "Pacific Standard Time (Mexico)": "America/Tijuana",
  "UTC-08": "Etc/GMT+8",
  "Pacific Standard Time": "America/Los_Angeles",
  "US Mountain Standard Time": "America/Phoenix",
  "Mountain Standard Time (Mexico)": "America/Mazatlan",
  "Mountain Standard Time": "America/Denver",
  "Yukon Standard Time": "America/Whitehorse",
  "Central America Standard Time": "America/Guatemala",
  "Central Standard Time": "America/Chicago",
  "Easter Island Standard Time": "Pacific/Easter",
  "Central Standard Time (Mexico)": "America/Mexico_City",
  "Canada Central Standard Time": "America/Regina",
  "SA Pacific Standard Time": "America/Bogota",
  "Eastern Standard Time (Mexico)": "America/Cancun",
  "Eastern Standard Time": "America/New_York",
  "Haiti Standard Time": "America/Port-au-Prince",
  "Cuba Standard Time": "America/Havana",
  "US Eastern Standard Time": "America/Indiana/Indianapolis",
  "Turks And Caicos Standard Time": "America/Grand_Turk",
  "Paraguay Standard Time": "America/Asuncion",
  "Atlantic Standard Time": "America/Halifax",
  "Venezuela Standard Time": "America/Caracas",
  "Central Brazilian Standard Time": "America/Cuiaba",
  "SA Western Standard Time": "America/La_Paz",
  "Pacific SA Standard Time": "America/Santiago",
  "Newfoundland Standard Time": "America/St_Johns",
  "Tocantins Standard Time": "America/Araguaina",
  "E. South America Standard Time": "America/Sao_Paulo",
  "SA Eastern Standard Time": "America/Cayenne",
  "Argentina Standard Time": "America/Argentina/Buenos_Aires",
  "Greenland Standard Time": "America/Nuuk",
  "Montevideo Standard Time": "America/Montevideo",
  "Magallanes Standard Time": "America/Punta_Arenas",
  "Saint Pierre Standard Time": "America/Miquelon",
  "Bahia Standard Time": "America/Bahia",
  "UTC-02": "Etc/GMT+2",
  "Azores Standard Time": "Atlantic/Azores",
  "Cape Verde Standard Time": "Atlantic/Cape_Verde",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "Sao Tome Standard Time": "Africa/Sao_Tome",
  "Morocco Standard Time": "Africa/Casablanca",
  "W. Europe Standard Time": "Europe/Berlin",
  "Central Europe Standard Time": "Europe/Budapest",
  "Romance Standard Time": "Europe/Paris",
  "Central European Standard Time": "Europe/Warsaw",
  "W. Central Africa Standard Time": "Africa/Lagos",
  "Jordan Standard Time": "Asia/Amman",
  "GTB Standard Time": "Europe/Bucharest",
  "Middle East Standard Time": "Asia/Beirut",
  "Egypt Standard Time": "Africa/Cairo",
  "E. Europe Standard Time": "Europe/Chisinau",
  "Syria Standard Time": "Asia/Damascus",
  "West Bank Standard Time": "Asia/Hebron",
  "South Africa Standard Time": "Africa/Johannesburg",
  "FLE Standard Time": "Europe/Kyiv",
  "Israel Standard Time": "Asia/Jerusalem",
  "South Sudan Standard Time": "Africa/Juba",
  "Kaliningrad Standard Time": "Europe/Kaliningrad",
  "Sudan Standard Time": "Africa/Khartoum",
  "Libya Standard Time": "Africa/Tripoli",
  "Namibia Standard Time": "Africa/Windhoek",
  "Arabic Standard Time": "Asia/Baghdad",
  "Turkey Standard Time": "Europe/Istanbul",
  "Arab Standard Time": "Asia/Riyadh",
  "Belarus Standard Time": "Europe/Minsk",
  "Russian Standard Time": "Europe/Moscow",
  "E. Africa Standard Time": "Africa/Nairobi",
  "Volgograd Standard Time": "Europe/Volgograd",
  "Iran Standard Time": "Asia/Tehran",
  "Arabian Standard Time": "Asia/Dubai",
  "Astrakhan Standard Time": "Europe/Astrakhan",
  "Azerbaijan Standard Time": "Asia/Baku",
  "Russia Time Zone 3": "Europe/Samara",
  "Mauritius Standard Time": "Indian/Mauritius",
  "Saratov Standard Time": "Europe/Saratov",
  "Georgian Standard Time": "Asia/Tbilisi",
  "Caucasus Standard Time": "Asia/Yerevan",
  "Afghanistan Standard Time": "Asia/Kabul",
  "West Asia Standard Time": "Asia/Tashkent",
  "Ekaterinburg Standard Time": "Asia/Yekaterinburg",
  "Pakistan Standard Time": "Asia/Karachi",
  "Qyzylorda Standard Time": "Asia/Qyzylorda",
  "India Standard Time": "Asia/Kolkata",
  "Sri Lanka Standard Time": "Asia/Colombo",
  "Nepal Standard Time": "Asia/Kathmandu",
  "Central Asia Standard Time": "Asia/Bishkek",
  "Bangladesh Standard Time": "Asia/Dhaka",
  "Omsk Standard Time": "Asia/Omsk",
  "Myanmar Standard Time": "Asia/Yangon",
  "SE Asia Standard Time": "Asia/Bangkok",
  "Altai Standard Time": "Asia/Barnaul",
  "W. Mongolia Standard Time": "Asia/Hovd",
  "North Asia Standard Time": "Asia/Krasnoyarsk",
  "N. Central Asia Standard Time": "Asia/Novosibirsk",
  "Tomsk Standard Time": "Asia/Tomsk",
  "China Standard Time": "Asia/Shanghai",
  "North Asia East Standard Time": "Asia/Irkutsk",
  "Singapore Standard Time": "Asia/Singapore",
  "W. Australia Standard Time": "Australia/Perth",
  "Taipei Standard Time": "Asia/Taipei",
  "Ulaanbaatar Standard Time": "Asia/Ulaanbaatar",
  "Aus Central W. Standard Time": "Australia/Eucla",
  "Transbaikal Standard Time": "Asia/Chita",
  "Tokyo Standard Time": "Asia/Tokyo",
  "North Korea Standard Time": "Asia/Pyongyang",
  "Korea Standard Time": "Asia/Seoul",
  "Yakutsk Standard Time": "Asia/Yakutsk",
  "Cen. Australia Standard Time": "Australia/Adelaide",
  "AUS Central Standard Time": "Australia/Darwin",
  "E. Australia Standard Time": "Australia/Brisbane",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "West Pacific Standard Time": "Pacific/Port_Moresby",
  "Tasmania Standard Time": "Australia/Hobart",
  "Vladivostok Standard Time": "Asia/Vladivostok",
  "Lord Howe Standard Time": "Australia/Lord_Howe",
  "Bougainville Standard Time": "Pacific/Bougainville",
  "Russia Time Zone 10": "Asia/Srednekolymsk",
  "Magadan Standard Time": "Asia/Magadan",
  "Norfolk Standard Time": "Pacific/Norfolk",
  "Sakhalin Standard Time": "Asia/Sakhalin",
  "Central Pacific Standard Time": "Pacific/Guadalcanal",
  "Russia Time Zone 11": "Asia/Kamchatka",
  "New Zealand Standard Time": "Pacific/Auckland",
  "UTC+12": "Etc/GMT-12",
  "Fiji Standard Time": "Pacific/Fiji",
  "Chatham Islands Standard Time": "Pacific/Chatham",
  "UTC+13": "Etc/GMT-13",
  "Tonga Standard Time": "Pacific/Tongatapu",
  "Samoa Standard Time": "Pacific/Apia",
  "Line Islands Standard Time": "Pacific/Kiritimati",
};

function zone(name: string) {
  return Object.hasOwn(windowsZones, name)
    ? (windowsZones[name] ?? name)
    : name;
}

export const graphTime = z.object({
  dateTime: z.string(),
  timeZone: z.string().min(1),
});

export function readTime(
  value: z.infer<typeof graphTime>,
  allDay = false,
  original?: string | null,
) {
  try {
    const local = Temporal.PlainDateTime.from(
      value.dateTime.replace(/Z$/u, ""),
    );
    if (allDay && local.toPlainTime().toString() === "00:00:00")
      return local.toPlainDate().toString();
    const instant = local
      .toZonedDateTime(zone(value.timeZone), { disambiguation: "reject" })
      .toInstant();
    return allDay && original
      ? instant.toZonedDateTimeISO(zone(original)).toPlainDate().toString()
      : instant.toString();
  } catch {
    throw new ClientError(
      "Cannot read the Outlook time zone. Check the event in Outlook.",
    );
  }
}

function parseInstant(value: string) {
  try {
    return Temporal.Instant.from(value);
  } catch {
    throw new ClientError("Use RFC 3339 times with offsets.");
  }
}

export function timeRange(start?: string, end?: string) {
  const duration = { hours: 30 * 24 };
  const to = end ? parseInstant(end) : undefined;
  const from = start
    ? parseInstant(start)
    : (to?.subtract(duration) ??
      Temporal.Instant.fromEpochMilliseconds(
        Math.floor(Date.now() / 60000) * 60000,
      ));
  const until = to ?? from.add(duration);
  if (Temporal.Instant.compare(from, until) >= 0)
    throw new ClientError("Supply an end after the start.");
  return { start: from.toString(), end: until.toString() };
}

export function writeTime(value: string, timeZone = "UTC") {
  try {
    const dateTime = value.includes("T")
      ? Temporal.Instant.from(value)
          .toZonedDateTimeISO(zone(timeZone))
          .toPlainDateTime()
      : Temporal.PlainDate.from(z.iso.date().parse(value)).toPlainDateTime();
    dateTime.toZonedDateTime(zone(timeZone), { disambiguation: "reject" });
    return { dateTime: dateTime.toString(), timeZone };
  } catch {
    throw new ClientError(
      "Cannot use this date or preserve the time zone. Use RFC 3339 timestamps or all-day dates, or change the event in Outlook.",
    );
  }
}

export function eventTimes(
  { start, end }: Changes,
  previous?: OutlookEventData,
) {
  if (!start && !end) return {};
  const isAllDay = !(start ?? end)?.includes("T");
  if (
    (start && end && start.includes("T") !== end.includes("T")) ||
    ((!start || !end) && previous?.isAllDay !== isAllDay)
  )
    throw new ClientError("Supply both start and end in the same format.");
  if (
    start &&
    end &&
    (isAllDay
      ? start >= end
      : Temporal.Instant.compare(parseInstant(start), parseInstant(end)) >= 0)
  )
    throw new ClientError("Supply an end after the start.");
  const startZone = previous?.originalStartTimeZone;
  const endZone = previous?.originalEndTimeZone;
  if (
    previous &&
    previous.type !== "singleInstance" &&
    ((start && !startZone) || (end && !endZone))
  )
    throw new ClientError(
      "Cannot preserve the series time zone. Change the time in Outlook.",
    );
  return {
    isAllDay,
    start: start ? writeTime(start, startZone || "UTC") : undefined,
    end: end ? writeTime(end, endZone || "UTC") : undefined,
  };
}
