export const SLIDE_INSET_CLASS = "py-4";

export function stopMouseSwipe(event: React.PointerEvent) {
  if (event.pointerType === "mouse") event.stopPropagation();
}
