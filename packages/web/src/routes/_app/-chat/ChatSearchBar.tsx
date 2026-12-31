import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useId, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { CHAT_HEADER_CLASS } from "./chatFrame";
import type { ChatSearch } from "./chatSearch";

export function ChatSearchButton({
  search,
  label,
  className,
}: {
  search: ChatSearch;
  label: string;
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
      aria-label={label}
      onClick={start}
    >
      <SearchIcon aria-hidden className="size-5" />
    </Button>
  );
}

export function ChatSearchBar({
  search,
  label,
  className,
}: {
  search: ChatSearch;
  label: string;
  className?: string | undefined;
}) {
  const { t } = useLingui();
  const statusId = useId();
  const barRef = useRef<HTMLElement>(null);
  const { position, total, close, inputRef } = search;
  const noMatches = total === 0;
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
  return (
    <header
      ref={barRef}
      role="search"
      className={cn(CHAT_HEADER_CLASS, className)}
    >
      <Input
        ref={inputRef}
        type="text"
        role="searchbox"
        enterKeyHint="search"
        aria-label={label}
        aria-describedby={statusId}
        placeholder={t`Search`}
        value={search.input}
        autoComplete="off"
        className="min-w-0 flex-1"
        onChange={(event) => {
          search.change(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          search.submit(event.shiftKey ? "newer" : "older");
        }}
      />
      <p
        id={statusId}
        role="status"
        aria-atomic
        className="shrink-0 px-1 text-sm whitespace-nowrap text-muted-foreground tabular-nums"
      >
        {search.query === "" ? null : search.failed ? (
          <Trans>Search failed</Trans>
        ) : search.loading ? (
          <Trans>Searching…</Trans>
        ) : position === undefined ? (
          <Trans>No matches</Trans>
        ) : (
          <Trans>
            {position} of {total}
          </Trans>
        )}
      </p>
      <Button
        type="button"
        variant="ghost"
        size="icon-touch"
        className="shrink-0"
        aria-label={t`Older match`}
        disabled={noMatches}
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
        className="shrink-0"
        aria-label={t`Newer match`}
        disabled={noMatches}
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
        className="shrink-0"
        aria-label={t`Close search`}
        onClick={search.close}
      >
        <XIcon aria-hidden className="size-5" />
      </Button>
    </header>
  );
}
