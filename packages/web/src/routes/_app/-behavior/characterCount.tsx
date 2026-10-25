import { useLingui } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";

import { useFormatNumber } from "../-settings/settingsShared";

const ANNOUNCE_DELAY_MS = 750;

export function useCharacterCountText(length: number, limit: number): string {
  const formatNumber = useFormatNumber();
  const { t } = useLingui();
  const max = formatNumber(limit);
  const over = length - limit;
  if (over > 0) {
    const count = formatNumber(over);
    return t`Over the limit by ${count}. Use at most ${max} characters.`;
  }
  const left = formatNumber(limit - length);
  return t`${left} characters left.`;
}

export function CountAnnouncement({
  text,
  active,
}: {
  text: string;
  active: boolean;
}) {
  const [spoken, setSpoken] = useState({ key: 0, text: "" });
  const announcedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!active) {
      announcedRef.current = null;
      return;
    }
    if (announcedRef.current === null) {
      announcedRef.current = text;
      return;
    }
    if (announcedRef.current === text) return;
    const timer = setTimeout(() => {
      announcedRef.current = text;
      setSpoken((current) => ({ key: current.key + 1, text }));
    }, ANNOUNCE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [active, text]);

  return (
    <div aria-live="polite" className="sr-only">
      <p key={spoken.key}>{spoken.text}</p>
    </div>
  );
}
