import type { HistoryState } from "@tanstack/react-router";

const TOP_KEY = "topOverlay";

export function withOverlay(
  state: HistoryState,
  key: string,
  value: unknown,
): HistoryState {
  return Object.assign({}, state, { [key]: value, [TOP_KEY]: key });
}

export function withoutOverlay(state: HistoryState, key: string): HistoryState {
  return Object.assign({}, state, { [key]: undefined, [TOP_KEY]: undefined });
}

export function overlayValue(state: HistoryState, key: string): unknown {
  return (state as Record<string, unknown>)[key];
}

export function isTopOverlay(state: HistoryState, key: string): boolean {
  return overlayValue(state, TOP_KEY) === key;
}
