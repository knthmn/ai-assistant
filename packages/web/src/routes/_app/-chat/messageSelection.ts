import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import {
  type HistoryState,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";

import type { MessageDto } from "@/definitions/message.defn";

import {
  clearSelection,
  selectedMessages,
  selectionToken,
  selectMessages,
  startSelection,
  toggleSelected,
  useSelectedMessages,
} from "./chatSession";
import {
  isTopOverlay,
  overlayValue,
  withOverlay,
  withoutOverlay,
} from "./overlayHistory";

const SELECTION_KEY = "messageSelection";

function selectionKeyOf(state: HistoryState): unknown {
  return overlayValue(state, SELECTION_KEY);
}

export function selectionText(
  i18n: I18n,
  messages: readonly MessageDto[],
): string {
  const format = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return [...messages]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((message) => {
      const author =
        message.author === "user" ? i18n._(msg`You`) : i18n._(msg`Assistant`);
      const lines = [`${author}, ${format.format(message.createdAt)}`];
      if (message.text !== "") lines.push(message.text);
      for (const { name } of message.files) {
        lines.push(i18n._(msg`Attachment: ${name}`));
      }
      return lines.join("\n");
    })
    .join("\n\n");
}

export interface MessageSelection {
  selected: ReadonlySet<string>;
  active: boolean;
  start: (messageId: string) => void;
  toggle: (messageId: string) => void;
  leave: () => void;
}

export function useMessageSelection(
  chatKey: string,
  shownIds?: readonly string[],
): MessageSelection {
  const router = useRouter();
  const navigate = useNavigate();
  const selected = useSelectedMessages(chatKey);
  const active = selected.size > 0;
  const shownRef = useRef(shownIds);
  useLayoutEffect(() => {
    shownRef.current = shownIds;
  });

  const actions = useMemo(() => {
    function markedHere(state: HistoryState): boolean {
      const token = selectionToken(chatKey);
      // bearer:disable javascript_lang_observable_timing
      return token !== undefined && selectionKeyOf(state) === token;
    }
    function leave() {
      const marked = markedHere(router.history.location.state);
      clearSelection(chatKey);
      if (!marked) return;
      if (isTopOverlay(router.history.location.state, SELECTION_KEY)) {
        router.history.back();
        return;
      }
      void navigate({
        to: ".",
        search: (previous) => previous,
        resetScroll: false,
        state: (previous) => withoutOverlay(previous, SELECTION_KEY),
        replace: true,
      });
    }
    return {
      start: (messageId: string) => {
        const token = startSelection(chatKey, messageId);
        void navigate({
          to: ".",
          search: (previous) => previous,
          resetScroll: false,
          state: (previous) => withOverlay(previous, SELECTION_KEY, token),
        });
      },
      toggle: (messageId: string) => {
        const current = selectedMessages(chatKey);
        const shown = shownRef.current;
        const others = [...current].filter(
          (id) =>
            id !== messageId && (shown === undefined || shown.includes(id)),
        );
        if (current.has(messageId) && others.length === 0) {
          leave();
        } else {
          toggleSelected(chatKey, messageId);
        }
      },
      leave,
      markedHere,
    };
  }, [chatKey, navigate, router]);

  const { markedHere, leave } = actions;
  useEffect(() => {
    if (!active) return;
    if (!markedHere(router.history.location.state)) {
      clearSelection(chatKey);
      return;
    }
    return router.history.subscribe(({ location }) => {
      if (!markedHere(location.state)) clearSelection(chatKey);
    });
  }, [active, chatKey, router, markedHere]);

  const shownKey = shownIds?.join(",");
  useEffect(() => {
    const shown = shownRef.current;
    if (shown === undefined) return;
    const current = selectedMessages(chatKey);
    if (current.size === 0) return;
    const kept = [...current].filter((id) => shown.includes(id));
    if (kept.length === current.size) return;
    if (kept.length === 0) {
      leave();
    } else {
      selectMessages(chatKey, kept);
    }
  }, [shownKey, chatKey, leave]);

  useEffect(() => {
    if (!active) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')
      ) {
        return;
      }
      leave();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [active, leave]);

  return {
    selected,
    active,
    start: actions.start,
    toggle: actions.toggle,
    leave,
  };
}
