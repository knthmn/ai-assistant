import { useLingui as useLinguiContext } from "@lingui/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";

import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { MESSAGE_SEARCH_MAX_LENGTH } from "@/definitions/message.defn";

import { CHAT_HEADER_CLASS } from "./chatFrame";
import type { ChatSearch } from "./chatSearch";

export type SearchedChat = "ready" | "empty" | "loading" | "failed";
export type OlderMatches = "loading" | "failed" | undefined;

const NAV_CLASS = "shrink-0 pointer-fine:size-9";

function useSearchLabel(main: boolean): string {
  const { t } = useLingui();
  return main ? t`Search in Main chat` : t`Search in this thread`;
}

export function ChatSearchButton({
  search,
  main,
  className,
}: {
  search: ChatSearch;
  main: boolean;
  className?: string;
}) {
  const { start, buttonRef } = search;
  return (
    <Button
      ref={buttonRef}
      type="button"
      variant="ghost"
      size="icon-touch"
      className={cn("shrink-0", className)}
      aria-label={useSearchLabel(main)}
      onClick={start}
    >
      <SearchIcon aria-hidden className="size-5" />
    </Button>
  );
}

export function ChatSearchBar({
  search,
  main,
  chat,
  older,
  onRetryOlder,
}: {
  search: ChatSearch;
  main: boolean;
  chat: SearchedChat;
  older: OlderMatches;
  onRetryOlder: () => void;
}) {
  const { t } = useLingui();
  const { i18n } = useLinguiContext();
  const label = useSearchLabel(main);
  const statusId = useId();
  const barRef = useRef<HTMLElement>(null);
  const inputElement = useRef<HTMLInputElement>(null);
  const { position, reachable, close, inputRef } = search;
  const asked = search.query !== "";
  const matched = asked && chat === "ready" && position !== undefined;
  useEffect(() => {
    const bar = barRef.current;
    if (bar === null) return;
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing
      ) {
        return;
      }
      event.preventDefault();
      close();
    }
    bar.addEventListener("keydown", onKeyDown);
    return () => {
      bar.removeEventListener("keydown", onKeyDown);
    };
  }, [close]);

  const note = searchNote({ search, main, chat, older, locale: i18n.locale });
  const retry =
    chat !== "ready" || !asked
      ? undefined
      : search.failed
        ? search.retry
        : older === "failed"
          ? onRetryOlder
          : undefined;

  return (
    <header
      ref={barRef}
      role="search"
      className={cn(CHAT_HEADER_CLASS, "relative gap-0.5")}
    >
      <InputGroup className="me-1 h-11 min-w-0 flex-1 rounded-md bg-background md:max-w-120 pointer-fine:h-9">
        <InputGroupAddon className="ps-3 max-md:hidden">
          <SearchIcon aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          ref={(node: HTMLInputElement | null) => {
            inputElement.current = node;
            inputRef(node);
          }}
          type="text"
          role="searchbox"
          enterKeyHint="search"
          autoComplete="off"
          maxLength={MESSAGE_SEARCH_MAX_LENGTH}
          aria-label={label}
          aria-describedby={statusId}
          placeholder={label}
          value={search.input}
          className="h-full min-w-0 text-sm text-ellipsis pointer-coarse:text-base"
          onChange={(event) => {
            search.change(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            search.submit(event.shiftKey ? "newer" : "older");
          }}
        />
        {matched && (
          <InputGroupAddon align="inline-end" className="pe-3">
            <InputGroupText
              aria-hidden
              className="font-normal whitespace-nowrap tabular-nums"
            >
              <Trans>
                {position} of {reachable}
              </Trans>
            </InputGroupText>
          </InputGroupAddon>
        )}
      </InputGroup>
      <Button
        type="button"
        variant="ghost"
        size="icon-touch"
        className={NAV_CLASS}
        aria-label={t`Older match`}
        title={t`Older match (Enter)`}
        disabled={!matched}
        focusableWhenDisabled
        onClick={() => {
          search.step("older");
        }}
      >
        <ChevronUpIcon aria-hidden className="size-5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-touch"
        className={NAV_CLASS}
        aria-label={t`Newer match`}
        title={t`Newer match (Shift+Enter)`}
        disabled={!matched}
        focusableWhenDisabled
        onClick={() => {
          search.step("newer");
        }}
      >
        <ChevronDownIcon aria-hidden className="size-5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-touch"
        className={cn(NAV_CLASS, "md:ms-auto")}
        aria-label={t`Close search`}
        title={t`Close search (Esc)`}
        onClick={close}
      >
        <XIcon aria-hidden className="size-5" />
      </Button>
      <div
        className={cn(
          note !== null &&
            "absolute inset-x-0 top-full z-30 flex min-h-11 items-center gap-3 border-y bg-background px-4 py-2 text-sm md:px-6",
        )}
      >
        <div id={statusId} role="status" className="min-w-0 flex-1">
          {matched && (
            <span className="sr-only">
              <Trans>
                Match {position} of {reachable}
              </Trans>
            </span>
          )}
          {note !== null && <p>{note}</p>}
        </div>
        {retry !== undefined && (
          <Button
            type="button"
            variant="outline"
            className="shrink-0 pointer-coarse:h-11"
            onClick={() => {
              inputElement.current?.focus();
              retry();
            }}
          >
            <Trans>Try again</Trans>
          </Button>
        )}
      </div>
    </header>
  );
}

function searchNote({
  search,
  main,
  chat,
  older,
  locale,
}: {
  search: ChatSearch;
  main: boolean;
  chat: SearchedChat;
  older: OlderMatches;
  locale: string;
}): ReactNode {
  if (search.query === "" || chat === "loading" || chat === "failed") {
    return null;
  }
  if (chat === "empty") {
    return main ? (
      <Trans>Main chat has no messages to search yet.</Trans>
    ) : (
      <Trans>This thread has no messages to search yet.</Trans>
    );
  }
  if (search.failed) return <Trans>Search failed.</Trans>;
  if (search.loading) return <Trans>Searching…</Trans>;
  if (search.position === undefined) {
    return <NoMatch query={search.query} main={main} />;
  }
  if (older === "loading") return <Trans>Loading older messages…</Trans>;
  if (older === "failed") return <Trans>Could not load older messages.</Trans>;
  if (search.total > search.reachable) {
    const format = new Intl.NumberFormat(locale);
    const reachable = format.format(search.reachable);
    const total = format.format(search.total);
    return (
      <Trans>
        Only the {reachable} newest of {total} matches are shown.
      </Trans>
    );
  }
  return null;
}

function NoMatch({ query, main }: { query: string; main: boolean }) {
  const quoted = <span className="wrap-anywhere">{query}</span>;
  if (/\s/u.test(query)) {
    return main ? (
      <Trans>
        No message in Main chat contains any of these words. Threads are not
        searched.
      </Trans>
    ) : (
      <Trans>
        No message in this thread contains any of these words. Main chat and
        other threads are not searched.
      </Trans>
    );
  }
  return main ? (
    <Trans>
      No message in Main chat contains “{quoted}”. Threads are not searched.
    </Trans>
  ) : (
    <Trans>
      No message in this thread contains “{quoted}”. Main chat and other threads
      are not searched.
    </Trans>
  );
}
