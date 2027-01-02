import { useSyncExternalStore } from "react";

import type { AgentLiveStatusDto } from "@/definitions/agentStatus.defn";
import type { AgentStatus } from "@/definitions/message.defn";
import type { ThreadRef } from "@/definitions/thread.defn";

export const STOPPED_SHOWN_MS = 5000;
export const LOST_AFTER_MS = 3000;

export type StoppedAgent = { agent: AgentLiveStatusDto; stoppedAt: number };

export type LiveStatusState = {
  connection: "connecting" | "live" | "lost";
  working: boolean;
  assistantChats: readonly ThreadRef[];
  agents: readonly AgentLiveStatusDto[];
  stopped: readonly StoppedAgent[];
  updatedAt: number | undefined;
  retrying: boolean;
};

const INITIAL: LiveStatusState = {
  connection: "connecting",
  working: false,
  assistantChats: [],
  agents: [],
  stopped: [],
  updatedAt: undefined,
  retrying: false,
};

let state = INITIAL;
let continuous = false;
let lostTimer: ReturnType<typeof setTimeout> | undefined;
let pruneTimer: ReturnType<typeof setTimeout> | undefined;
const holds = new Set<symbol>();
const listeners = new Set<() => void>();
const retryListeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function update(next: LiveStatusState) {
  state = next;
  for (const listener of listeners) listener();
}

function clearLostTimer() {
  clearTimeout(lostTimer);
  lostTimer = undefined;
}

function schedulePrune() {
  clearTimeout(pruneTimer);
  pruneTimer = undefined;
  if (holds.size > 0 || state.stopped.length === 0) return;
  const oldest = Math.min(...state.stopped.map((entry) => entry.stoppedAt));
  pruneTimer = setTimeout(
    () => {
      const now = Date.now();
      update({
        ...state,
        stopped: state.stopped.filter(
          (entry) => now - entry.stoppedAt < STOPPED_SHOWN_MS,
        ),
      });
      schedulePrune();
    },
    Math.max(0, oldest + STOPPED_SHOWN_MS - Date.now()),
  );
}

export function receiveLiveStatus({
  working,
  assistantChats,
  agents,
}: AgentStatus) {
  clearLostTimer();
  const now = Date.now();
  if (agents === null) {
    continuous = false;
    update({
      ...state,
      connection: state.connection === "connecting" ? "connecting" : "live",
      working,
      assistantChats,
      updatedAt: now,
      retrying: false,
    });
    return;
  }
  const known = new Set(state.agents.map((agent) => agent.id));
  const continued = new Set(
    agents
      .filter((agent) => !agent.reporting || !known.has(agent.id))
      .map((agent) => agent.name),
  );
  const ended = continuous
    ? state.agents.filter(
        (agent) => !agent.reporting && !continued.has(agent.name),
      )
    : [];
  continuous = true;
  update({
    connection: "live",
    working,
    assistantChats,
    agents,
    stopped: [
      ...state.stopped.filter((entry) => !continued.has(entry.agent.name)),
      ...ended.map((agent) => ({ agent, stoppedAt: now })),
    ],
    updatedAt: now,
    retrying: false,
  });
  schedulePrune();
}

export function liveStatusHeard() {
  if (state.connection !== "live") return;
  update({ ...state, updatedAt: Date.now() });
}

export function liveStatusConnecting({ missed }: { missed: boolean }) {
  if (missed) continuous = false;
  startLostTimer();
}

function startLostTimer() {
  lostTimer ??= setTimeout(() => {
    lostTimer = undefined;
    clearTimeout(pruneTimer);
    update({ ...state, connection: "lost", stopped: [], retrying: false });
  }, LOST_AFTER_MS);
}

export function liveStatusPaused() {
  continuous = false;
  clearLostTimer();
}

export function holdStoppedAgents(): () => void {
  const hold = Symbol("hold");
  holds.add(hold);
  schedulePrune();
  return () => {
    holds.delete(hold);
    schedulePrune();
  };
}

export function retryLiveStatus() {
  if (retryListeners.size === 0) return;
  clearLostTimer();
  startLostTimer();
  update({ ...state, retrying: true });
  for (const listener of retryListeners) listener();
}

export function onLiveStatusRetry(listener: () => void) {
  retryListeners.add(listener);
  return () => {
    retryListeners.delete(listener);
  };
}

export function clearLiveStatus() {
  clearLostTimer();
  clearTimeout(pruneTimer);
  pruneTimer = undefined;
  holds.clear();
  continuous = false;
  update(INITIAL);
}

export function useLiveStatus(): LiveStatusState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => INITIAL,
  );
}
