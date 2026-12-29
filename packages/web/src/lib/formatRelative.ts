const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 60 * 60],
  ["month", 30 * 24 * 60 * 60],
  ["week", 7 * 24 * 60 * 60],
  ["day", 24 * 60 * 60],
  ["hour", 60 * 60],
  ["minute", 60],
];

export function formatRelative(
  target: Date,
  now: number,
  locale: string,
  style: Intl.RelativeTimeFormatStyle = "long",
): string {
  const seconds = (target.getTime() - now) / 1000;
  const format = new Intl.RelativeTimeFormat(locale, {
    numeric: "always",
    style,
  });
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) {
      return format.format(Math.round(seconds / size), unit);
    }
  }
  return format.format(Math.round(seconds / 60), "minute");
}
