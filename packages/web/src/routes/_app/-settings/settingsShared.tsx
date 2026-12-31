import { useLingui } from "@lingui/react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

export type Removal = "deleted" | "missing";

export function useRemovalStatus() {
  const [removal, setRemoval] = useState<{
    key: number;
    kind: Removal | null;
  }>({ key: 0, kind: null });
  const ref = useRef<HTMLDivElement>(null);

  function announce(kind: Removal) {
    flushSync(() => {
      setRemoval((current) => ({ key: current.key + 1, kind }));
    });
    ref.current?.focus();
  }

  function clear() {
    setRemoval((current) =>
      current.kind === null ? current : { key: current.key, kind: null },
    );
  }

  return { removal, ref, announce, clear };
}

export function RemovalStatus({
  removal,
  statusRef,
  deleted,
  missing,
}: {
  removal: { key: number; kind: Removal | null };
  statusRef: RefObject<HTMLDivElement | null>;
  deleted: ReactNode;
  missing: ReactNode;
}) {
  return (
    <div
      ref={statusRef}
      tabIndex={-1}
      role="status"
      className="text-sm text-muted-foreground outline-none empty:sr-only"
    >
      {removal.kind === null ? null : (
        <p key={removal.key}>
          {removal.kind === "deleted" ? deleted : missing}
        </p>
      )}
    </div>
  );
}

export function useFormatNumber() {
  const { i18n } = useLingui();
  const format = new Intl.NumberFormat(i18n.locale);
  return (value: number) => format.format(value);
}

export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 60000);
    return () => {
      window.clearInterval(id);
    };
  }, []);
  return now;
}
