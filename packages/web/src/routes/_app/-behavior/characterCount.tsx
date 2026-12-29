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
    return over === 1
      ? t`1 character too many`
      : t`${count} characters too many`;
  }
  const count = formatNumber(length);
  return t`${count} of ${max} characters`;
}

export function CountAnnouncement({ text }: { text: string }) {
  const [spoken, setSpoken] = useState({ key: 0, text: "" });
  const announcedRef = useRef(text);

  useEffect(() => {
    if (announcedRef.current === text) return;
    const timer = setTimeout(() => {
      announcedRef.current = text;
      setSpoken((current) => ({ key: current.key + 1, text }));
    }, ANNOUNCE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [text]);

  return (
    <div aria-live="polite" className="sr-only">
      <p key={spoken.key}>{spoken.text}</p>
    </div>
  );
}
