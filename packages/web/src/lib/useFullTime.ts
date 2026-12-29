import { useLingui } from "@lingui/react";

export function useFullTime(): (date: Date) => string {
  const { i18n } = useLingui();
  const format = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (date) => format.format(date);
}
