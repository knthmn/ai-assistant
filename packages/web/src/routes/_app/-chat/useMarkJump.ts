import { useCallback, useState } from "react";

export function useMarkJump() {
  const [pending, setPending] = useState<string>();
  const start = useCallback((messageId: string | undefined) => {
    setPending(messageId);
  }, []);
  const done = useCallback(() => {
    setPending(undefined);
  }, []);
  return { target: pending, start, done };
}
