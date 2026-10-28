import { type KeyboardEvent, useRef } from "react";

export function useCompositionGuard() {
  const composing = useRef(false);
  return {
    isComposing: (event: KeyboardEvent) =>
      event.nativeEvent.isComposing || composing.current,
    handlers: {
      onCompositionStart: () => {
        composing.current = true;
      },
      onCompositionEnd: () => {
        setTimeout(() => {
          composing.current = false;
        });
      },
    },
  };
}
