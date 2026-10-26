let handler: (() => void) | undefined;

export function onSessionEnded(next: () => void) {
  handler = next;
}

export function sessionEnded() {
  handler?.();
}
