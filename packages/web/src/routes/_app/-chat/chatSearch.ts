import { useQuery } from "@tanstack/react-query";
import {
  type HistoryState,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { MESSAGE_SEARCH_MAX_LENGTH } from "@/definitions/message.defn";
import type { ThreadRef } from "@/definitions/thread.defn";
import { orpc } from "@/lib/orpc";
import { highlightTerms, matchPattern } from "@/lib/searchTerms";

import {
  isTopOverlay,
  overlayValue,
  withOverlay,
  withoutOverlay,
} from "./overlayHistory";

export const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_KEY = "chatSearch";
const NO_IDS: readonly string[] = [];

export type MatchDirection = "older" | "newer";

export function stepMatch(
  ids: readonly string[],
  current: string | undefined,
  direction: MatchDirection,
): string | undefined {
  if (current === undefined) return ids[0];
  return direction === "older"
    ? (ids.find((id) => id < current) ?? ids[0])
    : (ids.findLast((id) => id > current) ?? ids.at(-1));
}

export function matchIndex(
  ids: readonly string[],
  chosen: string | undefined,
): number {
  if (chosen === undefined) return 0;
  const index = ids.findIndex((id) => id <= chosen);
  return index === -1 ? Math.max(ids.length - 1, 0) : index;
}

function searchKeyOf(state: HistoryState): unknown {
  return overlayValue(state, SEARCH_KEY);
}

export interface ChatSearch {
  open: boolean;
  closing: boolean;
  input: string;
  query: string;
  loading: boolean;
  failed: boolean;
  total: number;
  reachable: number;
  position: number | undefined;
  currentId: string | undefined;
  jumpTarget: string | undefined;
  pattern: RegExp | undefined;
  retry: () => void;
  start: () => void;
  close: () => void;
  change: (value: string) => void;
  submit: (direction: MatchDirection) => void;
  step: (direction: MatchDirection) => void;
  jumped: (messageId: string) => void;
  buttonRef: (node: HTMLButtonElement | null) => void;
  inputRef: (node: HTMLInputElement | null) => void;
}

export function useChatSearch(scope: ThreadRef | undefined): ChatSearch {
  const router = useRouter();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [chosenId, setChosenId] = useState<string>();
  const [jumpPending, setJumpPending] = useState(false);
  const token = useRef<string | undefined>(undefined);
  const committed = useRef("");
  const debounce = useRef<number | undefined>(undefined);
  const restoreFocus = useRef(false);
  const focusInput = useRef(false);

  const results = useQuery({
    ...orpc.chat.search.queryOptions({
      input: { scope: scope ?? "main", query },
    }),
    networkMode: "always",
    enabled: open && scope !== undefined && query !== "",
  });
  const ids = results.data?.ids ?? NO_IDS;
  const failed =
    results.isError && !results.isFetching && results.data === undefined;
  const index = matchIndex(ids, chosenId);
  const currentId = ids[index];
  const pattern = useMemo(() => matchPattern(highlightTerms(query)), [query]);

  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (!closing) return;
    return router.subscribe("onRendered", () => {
      setClosing(false);
    });
  }, [closing, router]);

  const reset = useCallback(() => {
    window.clearTimeout(debounce.current);
    debounce.current = undefined;
    token.current = undefined;
    committed.current = "";
    setOpen(false);
    setInput("");
    setQuery("");
    setChosenId(undefined);
    setJumpPending(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    return router.history.subscribe(({ location, action }) => {
      if (action.type === "PUSH" || action.type === "REPLACE") return;
      if (searchKeyOf(location.state) !== token.current) {
        restoreFocus.current = true;
        setClosing(true);
        reset();
      }
    });
  }, [open, router, reset]);

  useEffect(
    () => () => {
      window.clearTimeout(debounce.current);
    },
    [],
  );

  const jumped = useCallback((messageId: string) => {
    setChosenId(messageId);
    setJumpPending(false);
  }, []);

  const commit = useCallback((value: string): boolean => {
    window.clearTimeout(debounce.current);
    debounce.current = undefined;
    const next = value.trim().slice(0, MESSAGE_SEARCH_MAX_LENGTH).trim();
    if (next === committed.current) return false;
    committed.current = next;
    setQuery(next);
    setChosenId(undefined);
    setJumpPending(next !== "");
    return true;
  }, []);

  const step = useCallback(
    (direction: MatchDirection) => {
      const next = stepMatch(ids, chosenId ?? ids[0], direction);
      if (next === undefined) return;
      setChosenId(next);
      setJumpPending(true);
    },
    [ids, chosenId],
  );

  const start = useCallback(() => {
    if (token.current !== undefined) return;
    const created = crypto.randomUUID();
    token.current = created;
    focusInput.current = true;
    setOpen(true);
    void navigate({
      to: ".",
      search: (previous) => previous,
      resetScroll: false,
      state: (previous) => withOverlay(previous, SEARCH_KEY, created),
    });
  }, [navigate]);

  const close = useCallback(() => {
    restoreFocus.current = true;
    const marked =
      token.current !== undefined &&
      searchKeyOf(router.history.location.state) === token.current;
    reset();
    if (!marked) return;
    setClosing(true);
    if (isTopOverlay(router.history.location.state, SEARCH_KEY)) {
      router.history.back();
      return;
    }
    void navigate({
      to: ".",
      search: (previous) => previous,
      resetScroll: false,
      state: (previous) => withoutOverlay(previous, SEARCH_KEY),
      replace: true,
    });
  }, [router, navigate, reset]);

  const change = useCallback(
    (value: string) => {
      setInput(value);
      window.clearTimeout(debounce.current);
      debounce.current = window.setTimeout(() => {
        commit(value);
      }, SEARCH_DEBOUNCE_MS);
    },
    [commit],
  );

  const submit = useCallback(
    (direction: MatchDirection) => {
      if (!commit(input)) step(direction);
    },
    [commit, input, step],
  );

  const inputRef = useCallback((node: HTMLInputElement | null) => {
    if (node === null || !focusInput.current) return;
    focusInput.current = false;
    node.focus();
  }, []);

  const buttonRef = useCallback((node: HTMLButtonElement | null) => {
    if (node === null || !restoreFocus.current) return;
    node.focus();
    restoreFocus.current = document.activeElement !== node;
  }, []);

  return {
    open,
    closing,
    input,
    query,
    loading: results.data === undefined && !failed,
    failed,
    total: results.data?.total ?? 0,
    reachable: ids.length,
    position: currentId === undefined ? undefined : index + 1,
    currentId,
    jumpTarget: jumpPending ? currentId : undefined,
    pattern,
    retry: () => {
      void results.refetch();
    },
    start,
    close,
    change,
    submit,
    step,
    jumped,
    buttonRef,
    inputRef,
  };
}
