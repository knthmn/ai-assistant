import {
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useRef,
} from "react";

export const SWIPE_EDGE_PX = 24;
export const SWIPE_THRESHOLD_PX = 64;
const SWIPE_SLOP_PX = 10;
const SWIPE_MAX_PX = 96;
const SWIPE_VIBRATE_MS = 10;

type Drag = {
  pointerId: number;
  x: number;
  y: number;
  mode: "pending" | "swipe";
  armed: boolean;
};

export type SwipeHandlers = {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
  onClickCapture: (event: MouseEvent<HTMLElement>) => void;
};

function offsetFor(dx: number): number {
  if (dx <= SWIPE_THRESHOLD_PX) return Math.max(0, dx);
  return Math.min(
    SWIPE_MAX_PX,
    SWIPE_THRESHOLD_PX + (dx - SWIPE_THRESHOLD_PX) / 3,
  );
}

export function useSwipeReply(
  onReply: (() => void) | undefined,
  iconRef: RefObject<HTMLElement | null>,
): SwipeHandlers | undefined {
  const drag = useRef<Drag | undefined>(undefined);
  const swiped = useRef(false);
  if (onReply === undefined) return undefined;

  function show(element: HTMLElement, offset: number) {
    if (offset === 0) {
      element.style.removeProperty("translate");
      element.removeAttribute("data-swiping");
    } else {
      element.style.translate = `${String(offset)}px 0`;
      element.setAttribute("data-swiping", "");
    }
    const icon = iconRef.current;
    if (icon !== null) {
      icon.style.opacity = String(Math.min(1, offset / SWIPE_THRESHOLD_PX));
    }
  }

  function end(element: HTMLElement) {
    drag.current = undefined;
    show(element, 0);
  }

  return {
    onPointerDown: (event) => {
      swiped.current = false;
      drag.current = undefined;
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      if (event.clientX < SWIPE_EDGE_PX) return;
      drag.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        mode: "pending",
        armed: false,
      };
    },
    onPointerMove: (event) => {
      const current = drag.current;
      if (current === undefined || event.pointerId !== current.pointerId) {
        return;
      }
      const dx = event.clientX - current.x;
      const dy = event.clientY - current.y;
      if (current.mode === "pending") {
        if (Math.hypot(dx, dy) < SWIPE_SLOP_PX) return;
        if (dx <= 0 || Math.abs(dy) >= Math.abs(dx)) {
          drag.current = undefined;
          return;
        }
        current.mode = "swipe";
        swiped.current = true;
      }
      show(event.currentTarget, offsetFor(dx));
      const armed = dx >= SWIPE_THRESHOLD_PX;
      if (armed && !current.armed && "vibrate" in navigator) {
        navigator.vibrate(SWIPE_VIBRATE_MS);
      }
      current.armed = armed;
    },
    onPointerUp: (event) => {
      const current = drag.current;
      if (current === undefined || event.pointerId !== current.pointerId) {
        return;
      }
      end(event.currentTarget);
      if (current.mode === "swipe" && current.armed) onReply();
    },
    onPointerCancel: (event) => {
      if (drag.current?.pointerId !== event.pointerId) return;
      end(event.currentTarget);
    },
    onClickCapture: (event) => {
      if (!swiped.current) return;
      swiped.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
