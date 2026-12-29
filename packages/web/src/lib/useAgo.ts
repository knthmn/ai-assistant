import { useLingui as useLinguiCore } from "@lingui/react";
import { useLingui } from "@lingui/react/macro";

import { formatRelative } from "@/lib/formatRelative";
import { useNow } from "@/lib/useNow";

const MINUTE_MS = 60_000;

export function useAgo(): (date: Date) => string {
  const { t } = useLingui();
  const { i18n } = useLinguiCore();
  const now = useNow();
  return (date) =>
    now - date.getTime() < MINUTE_MS
      ? t`just now`
      : formatRelative(date, now, i18n.locale, "short");
}
