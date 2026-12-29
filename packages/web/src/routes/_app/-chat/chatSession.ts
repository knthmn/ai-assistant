import { useSyncExternalStore } from "react";

import {
  type MessageDto,
  type MessageQuoteDto,
  quoteExcerpt,
} from "@/definitions/message.defn";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { clearLiveStatus } from "./liveStatusStore";
import type { PendingMessage } from "./usePendingMessages";

export const MAIN_CHAT = "main";
export const NEW_CHAT = "new";
const DRAFT_KEY_PREFIX = "chat-draft:";

export type Attachment = {
  key: string;
  file: File;
  previewUrl: string | undefined;
};

export type AttachmentProblem = {
  text: string;
  appSettings: boolean;
};

export type Announcement = { key: number; text: string };

export type ScrollPosition =
  | { atBottom: true }
  | { atBottom: false; anchorId: string; offset: number };

class Listeners {
  readonly #listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  protected emit() {
    for (const listener of this.#listeners) listener();
  }
}

class KeyedStore<T> extends Listeners {
  readonly #values = new Map<string, T>();

  constructor(readonly empty: T) {
    super();
  }

  get(key: string): T {
    return this.#values.get(key) ?? this.empty;
  }

  set(key: string, value: T) {
    if (value === this.empty) {
      this.#values.delete(key);
    } else {
      this.#values.set(key, value);
    }
    this.emit();
  }

  prime(key: string, value: T) {
    if (value !== this.empty) this.#values.set(key, value);
  }

  update(key: string, change: (current: T) => T) {
    this.set(key, change(this.get(key)));
  }

  values(): T[] {
    return [...this.#values.values()];
  }

  clear() {
    this.#values.clear();
    this.emit();
  }
}

class ValueStore<T> extends Listeners {
  #value: T;

  constructor(readonly empty: T) {
    super();
    this.#value = empty;
  }

  get(): T {
    return this.#value;
  }

  set(value: T) {
    if (value === this.#value) return;
    this.#value = value;
    this.emit();
  }
}

function useKeyed<T>(store: KeyedStore<T>, key: string): T {
  return useSyncExternalStore(
    store.subscribe,
    () => store.get(key),
    () => store.empty,
  );
}

function readStoredDraft(key: string): string {
  try {
    return window.localStorage.getItem(DRAFT_KEY_PREFIX + key) ?? "";
  } catch {
    return "";
  }
}

function writeStoredDraft(key: string, text: string) {
  try {
    if (text === "") {
      window.localStorage.removeItem(DRAFT_KEY_PREFIX + key);
    } else {
      window.localStorage.setItem(DRAFT_KEY_PREFIX + key, text);
    }
  } catch {
    return;
  }
}

function removeStoredDrafts() {
  try {
    const storage = window.localStorage;
    const keys = Array.from({ length: storage.length }, (_, index) =>
      storage.key(index),
    ).filter((key) => key?.startsWith(DRAFT_KEY_PREFIX) === true);
    for (const key of keys) {
      if (key !== null) storage.removeItem(key);
    }
  } catch {
    return;
  }
}

const drafts = new KeyedStore("");
const loadedDrafts = new Set<string>();

function draft(key: string): string {
  if (!loadedDrafts.has(key)) {
    loadedDrafts.add(key);
    drafts.prime(key, readStoredDraft(key));
  }
  return drafts.get(key);
}

export function setDraft(key: string, text: string) {
  loadedDrafts.add(key);
  drafts.set(key, text);
  writeStoredDraft(key, text);
}

export function appendToDraft(key: string, text: string) {
  const current = draft(key).trimEnd();
  setDraft(key, current === "" ? text : `${current}\n${text}`);
}

export function useDraft(key: string): string {
  return useSyncExternalStore(
    drafts.subscribe,
    () => draft(key),
    () => "",
  );
}

const NO_ATTACHMENTS: readonly Attachment[] = [];
export const attachments = new KeyedStore(NO_ATTACHMENTS);

export function useAttachmentItems(key: string): readonly Attachment[] {
  return useKeyed(attachments, key);
}

export const attachmentProblems = new KeyedStore<AttachmentProblem | undefined>(
  undefined,
);

export function useAttachmentProblem(
  key: string,
): AttachmentProblem | undefined {
  return useKeyed(attachmentProblems, key);
}

const NO_ANNOUNCEMENT: Announcement = { key: 0, text: "" };
export const attachmentAnnouncements = new KeyedStore(NO_ANNOUNCEMENT);

export function useAttachmentAnnouncement(key: string): Announcement {
  return useKeyed(attachmentAnnouncements, key);
}

export function revokePreview(attachment: Attachment) {
  if (attachment.previewUrl !== undefined) {
    URL.revokeObjectURL(attachment.previewUrl);
  }
}

const NO_PENDING: readonly PendingMessage[] = [];
export const pendingMessages = new KeyedStore(NO_PENDING);

export function usePendingList(key: string): readonly PendingMessage[] {
  return useKeyed(pendingMessages, key);
}

export function quoteOf(message: MessageDto): MessageQuoteDto {
  return {
    id: message.id,
    author: message.author,
    excerpt: quoteExcerpt(message.text),
    threadId: message.threadId,
    file: message.files[0] ?? null,
  };
}

const replyTargets = new KeyedStore<MessageQuoteDto | undefined>(undefined);

export function startReply(key: string, message: MessageDto) {
  replyTargets.set(key, quoteOf(message));
}

export function cancelReply(key: string) {
  replyTargets.set(key, undefined);
}

export function useReplyTarget(key: string): MessageQuoteDto | undefined {
  return useKeyed(replyTargets, key);
}

const NO_SELECTION: ReadonlySet<string> = new Set();
const selections = new KeyedStore(NO_SELECTION);

const selectionTokens = new Map<string, string>();

export function startSelection(key: string, messageId: string): string {
  const token = crypto.randomUUID();
  selectionTokens.set(key, token);
  selections.set(key, new Set([messageId]));
  return token;
}

export function selectionToken(key: string): string | undefined {
  return selections.get(key).size === 0 ? undefined : selectionTokens.get(key);
}

export function selectMessages(key: string, messageIds: readonly string[]) {
  selections.set(
    key,
    messageIds.length === 0 ? NO_SELECTION : new Set(messageIds),
  );
}

export function toggleSelected(key: string, messageId: string) {
  selections.update(key, (current) => {
    const next = new Set(current);
    if (!next.delete(messageId)) next.add(messageId);
    return next.size === 0 ? NO_SELECTION : next;
  });
}

export function clearSelection(key: string) {
  selectionTokens.delete(key);
  selections.set(key, NO_SELECTION);
}

export function selectedMessages(key: string): ReadonlySet<string> {
  return selections.get(key);
}

export function useSelectedMessages(key: string): ReadonlySet<string> {
  return useKeyed(selections, key);
}

const replyFailure = new ValueStore<string | undefined>(undefined);

export function setReplyFailure(messageId: string | undefined) {
  replyFailure.set(messageId);
}

export function useReplyFailure(): string | undefined {
  return useSyncExternalStore(
    replyFailure.subscribe,
    () => replyFailure.get(),
    () => replyFailure.empty,
  );
}

export type NavigationState = {
  mainUnread: boolean;
  threads: readonly ThreadSummaryDto[];
};

const navigationState = new ValueStore<NavigationState | undefined>(undefined);

export function setNavigationState(state: NavigationState | undefined) {
  navigationState.set(state);
}

export function useNavigationState(): NavigationState | undefined {
  return useSyncExternalStore(
    navigationState.subscribe,
    () => navigationState.get(),
    () => navigationState.empty,
  );
}

export function anyUnread(state: NavigationState | undefined): boolean {
  return (
    state !== undefined &&
    (state.mainUnread ||
      state.threads.some(
        (thread) => thread.unread && thread.archivedAt === null,
      ))
  );
}

let streamEndedAt: number | undefined;

let composerFocusPending = false;

export function focusComposerAfterCreate() {
  composerFocusPending = true;
}

export function takeComposerFocus(): boolean {
  const pending = composerFocusPending;
  composerFocusPending = false;
  return pending;
}

export function lastStreamEnd(): number | undefined {
  return streamEndedAt;
}

export function setLastStreamEnd(time: number) {
  streamEndedAt = time;
}

export const scrollPositions = new Map<string, ScrollPosition>();
export const bottomInsets = new Map<string, number>();

const SIGNED_OUT_MESSAGE = "signed-out";
let signedOutElsewhere: (() => void) | undefined;
const channel =
  typeof BroadcastChannel === "undefined"
    ? undefined
    : new BroadcastChannel("chat-session");
channel?.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (event.data !== SIGNED_OUT_MESSAGE) return;
  clearChatSession();
  signedOutElsewhere?.();
});

export function onSignedOutElsewhere(handler: () => void) {
  signedOutElsewhere = handler;
  return () => {
    if (signedOutElsewhere === handler) signedOutElsewhere = undefined;
  };
}

export function signOutChatSession() {
  clearChatSession();
  channel?.postMessage(SIGNED_OUT_MESSAGE);
}

export function clearChatSession() {
  removeStoredDrafts();
  loadedDrafts.clear();
  drafts.clear();
  for (const items of attachments.values()) {
    for (const item of items) revokePreview(item);
  }
  attachments.clear();
  attachmentProblems.clear();
  attachmentAnnouncements.clear();
  pendingMessages.clear();
  replyTargets.clear();
  selections.clear();
  selectionTokens.clear();
  setReplyFailure(undefined);
  setNavigationState(undefined);
  clearLiveStatus();
  streamEndedAt = undefined;
  scrollPositions.clear();
  bottomInsets.clear();
}
