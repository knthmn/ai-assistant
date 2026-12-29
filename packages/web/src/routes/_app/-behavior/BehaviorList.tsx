import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { CheckIcon, SearchIcon, XIcon } from "lucide-react";
import { type ReactNode, useDeferredValue, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { useFormatNumber } from "../-settings/settingsShared";

const PAGE_SIZE = 10;

export function BehaviorList<T>({
  label,
  searchLabel,
  items,
  searchText,
  problem,
  row,
  noMatches,
}: {
  label: string;
  searchLabel: string;
  items: T[];
  searchText: (item: T) => string;
  problem?: (item: T) => boolean;
  row: (item: T, query: string) => ReactNode;
  noMatches: (query: string) => string;
}) {
  const { t } = useLingui();
  const format = useFormatNumber();
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [text, setText] = useState("");
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [requestedPage, setPage] = useState(1);
  const query = useDeferredValue(text.trim().replaceAll(/\s+/gu, " "));
  const needle = query.toLowerCase();
  const problems = problem ? items.filter(problem) : [];
  const filtered = onlyProblems && problems.length > 0;
  const source = filtered ? problems : items;
  const results =
    needle === ""
      ? source
      : source.filter((item) =>
          searchText(item)
            .replaceAll(/\s+/gu, " ")
            .toLowerCase()
            .includes(needle),
        );
  const pages = Math.ceil(results.length / PAGE_SIZE);
  const page = Math.max(1, Math.min(requestedPage, pages));
  const start = (page - 1) * PAGE_SIZE;
  const total = format(items.length);
  const found = format(results.length);
  const current = format(page);
  const last = format(pages);
  function find(value: string) {
    setText(value);
    setPage(1);
  }
  function go(next: number) {
    flushSync(() => {
      setPage(next);
    });
    list.current?.querySelector("button")?.focus({ preventScroll: true });
    list.current?.scrollIntoView({ block: "start" });
  }
  return (
    <section aria-label={label}>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div className="relative min-w-36 flex-1 sm:max-w-72">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={search}
            type="search"
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={text}
            onChange={(event) => {
              find(event.target.value);
            }}
            autoComplete="off"
            className="h-9 w-full rounded-md bg-background ps-9 pe-9 placeholder:text-muted-foreground md:text-sm pointer-coarse:h-11 [&::-webkit-search-cancel-button]:hidden"
          />
          {text !== "" ? (
            <Button
              type="button"
              size="icon-adaptive"
              variant="ghost"
              className="absolute end-0 top-1/2 -translate-y-1/2"
              aria-label={t`Clear search`}
              onClick={() => {
                find("");
                search.current?.focus();
              }}
            >
              <XIcon aria-hidden />
            </Button>
          ) : null}
        </div>
        {problems.length > 0 ? (
          <Button
            type="button"
            variant={filtered ? "secondary" : "outline"}
            aria-pressed={filtered}
            className="pointer-coarse:h-11"
            onClick={() => {
              setOnlyProblems(!filtered);
              setPage(1);
            }}
          >
            {filtered ? <CheckIcon aria-hidden /> : null}
            <Trans>With problems</Trans>
            <span className="text-muted-foreground tabular-nums">
              {format(problems.length)}
            </span>
          </Button>
        ) : null}
      </div>
      <ul
        ref={list}
        className="scroll-mt-14 divide-y border-y text-sm pointer-coarse:scroll-mt-16"
      >
        {results
          .slice(start, start + PAGE_SIZE)
          .map((item) => row(item, query))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div
          role="status"
          className={cn(
            "wrap-anywhere tabular-nums",
            results.length === 0
              ? "w-full border-b py-5"
              : "pt-3 text-muted-foreground",
            pages <= 1 && query === "" && !filtered && "sr-only",
          )}
        >
          {results.length === 0 ? (
            noMatches(query)
          ) : pages > 1 ? (
            <Trans>
              Page {current} of {last}
            </Trans>
          ) : (
            <Trans>
              {found} of {total}
            </Trans>
          )}
        </div>
        {pages > 1 ? (
          <div className="flex gap-2 pt-3">
            <Button
              type="button"
              variant="outline"
              className="pointer-coarse:h-11"
              disabled={page === 1}
              onClick={() => {
                go(page - 1);
              }}
            >
              <Trans>Previous</Trans>
            </Button>
            <Button
              type="button"
              variant="outline"
              className="pointer-coarse:h-11"
              disabled={page === pages}
              onClick={() => {
                go(page + 1);
              }}
            >
              <Trans>Next</Trans>
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
