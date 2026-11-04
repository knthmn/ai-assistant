import { useCallback, useState } from "react";

export type ReadState = { unread: boolean; readUpToId: string | null };

type Frozen = { unreadAfter: string | null | undefined };

export function useUnreadDivider(
  read: ReadState | undefined,
  open: boolean,
): { unreadAfter: string | null | undefined; clear: () => void } {
  const [frozen, setFrozen] = useState<Frozen>();
  if (!open && frozen !== undefined) {
    setFrozen(undefined);
  } else if (open && frozen === undefined && read !== undefined) {
    setFrozen({ unreadAfter: read.unread ? read.readUpToId : undefined });
  }
  const clear = useCallback(() => {
    setFrozen({ unreadAfter: undefined });
  }, []);
  return {
    unreadAfter: open ? frozen?.unreadAfter : undefined,
    clear,
  };
}
