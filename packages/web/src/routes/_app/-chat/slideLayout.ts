export const SLIDE_INSET_CLASS = "pt-24 pb-28";

export function stopMouseSwipe(event: React.PointerEvent) {
  if (event.pointerType === "mouse") event.stopPropagation();
}
