import type { ScrollPosition } from "./chatSession";

export type MessageBox = { id: string; top: number; bottom: number };

export function pickAnchor(
  boxes: Iterable<MessageBox>,
  viewTop: number,
): { anchorId: string; offset: number } | undefined {
  for (const box of boxes) {
    if (box.bottom > viewTop) {
      return { anchorId: box.id, offset: box.top - viewTop };
    }
  }
  return undefined;
}

export function anchorScrollTop(input: {
  scrollTop: number;
  viewTop: number;
  anchorTop: number;
  offset: number;
}): number {
  return input.scrollTop + input.anchorTop - input.viewTop - input.offset;
}

function* messageBoxes(scroller: HTMLElement): Generator<MessageBox> {
  for (const element of scroller.querySelectorAll<HTMLElement>(
    "[data-message-id]",
  )) {
    const rect = element.getBoundingClientRect();
    yield {
      id: element.dataset["messageId"] ?? "",
      top: rect.top,
      bottom: rect.bottom,
    };
  }
}

export function readScrollPosition(
  scroller: HTMLElement,
  atBottom: boolean,
): ScrollPosition {
  if (atBottom) return { atBottom: true };
  const anchor = pickAnchor(
    messageBoxes(scroller),
    scroller.getBoundingClientRect().top,
  );
  return anchor === undefined
    ? { atBottom: true }
    : { atBottom: false, ...anchor };
}

export function restoreScrollPosition(
  scroller: HTMLElement,
  position: ScrollPosition | undefined,
): boolean {
  if (position === undefined || position.atBottom) return false;
  const anchor = scroller.querySelector(
    `[data-message-id="${CSS.escape(position.anchorId)}"]`,
  );
  if (anchor === null) return false;
  scroller.scrollTop = anchorScrollTop({
    scrollTop: scroller.scrollTop,
    viewTop: scroller.getBoundingClientRect().top,
    anchorTop: anchor.getBoundingClientRect().top,
    offset: position.offset,
  });
  return true;
}
