export function focusMessageRow(row: HTMLElement) {
  makeFocusable(row);
  row.focus({ preventScroll: true });
}

function makeFocusable(row: HTMLElement) {
  row.tabIndex = 0;
  row.addEventListener(
    "blur",
    () => {
      row.removeAttribute("tabindex");
    },
    { once: true },
  );
}

export function messageFocusTarget(
  list: HTMLElement,
  messageId: string,
  opener: Element | null,
): HTMLElement {
  const row = list.querySelector<HTMLElement>(
    `[data-message-id="${CSS.escape(messageId)}"]`,
  );
  if (row === null) return list;
  if (window.matchMedia("(pointer: fine)").matches) {
    const button =
      opener instanceof HTMLElement && row.contains(opener) && opener !== row
        ? opener
        : row.querySelector<HTMLElement>(
            '[role="toolbar"] [aria-haspopup="menu"]',
          );
    if (button !== null) return button;
  }
  makeFocusable(row);
  return row;
}
