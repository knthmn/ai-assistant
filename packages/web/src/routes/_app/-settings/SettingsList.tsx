import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { SearchIcon } from "lucide-react";
import { type ReactNode, type Ref, useId, useRef, useState } from "react";

import { ItemMenu, useItemMenu } from "@/components/layout/item";
import { Button } from "@/components/ui/button";
import { MenuItem } from "@/components/ui/menu";

import { useFormatNumber } from "./settingsShared";

export function SettingsSection({
  title,
  extra,
  headingRef,
  children,
}: {
  title: ReactNode;
  extra?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 pb-2">
        <h2
          id={id}
          ref={headingRef}
          tabIndex={-1}
          className="font-semibold outline-none"
        >
          {title}
        </h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

const pageSize = 10;
export function SettingsList<T>({
  items,
  find,
  text,
  filter,
  children,
}: {
  items: readonly T[];
  find: string;
  text: (item: T) => string;
  filter?: { label: string; matches: (item: T) => boolean };
  children: (item: T) => ReactNode;
}) {
  const { t } = useLingui();
  const format = useFormatNumber();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [only, setOnly] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const needle = search.trim().toLowerCase();
  const count = filter ? items.filter(filter.matches).length : 0;
  const rows = items.filter(
    (item) =>
      (!only || !filter || filter.matches(item)) &&
      (!needle || text(item).toLowerCase().includes(needle)),
  );
  const at = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const start = at * pageSize;
  const total = format(rows.length);
  const from = format(start + 1);
  const end = format(Math.min(start + pageSize, rows.length));
  const all = format(items.length);
  function go(to: number) {
    setPage(to);
    top.current?.focus({ preventScroll: true });
    top.current?.scrollIntoView({ block: "start" });
  }
  return (
    <div ref={top} tabIndex={-1} className="outline-none">
      {(items.length > pageSize || search || only) && (
        <div className="flex items-center gap-2 pb-3">
          <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-background px-2.5 text-sm focus-within:ring-3 focus-within:ring-ring/50 md:max-w-72 pointer-coarse:h-11">
            <SearchIcon
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
            <input
              type="search"
              aria-label={find}
              placeholder={find}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(0);
              }}
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground pointer-coarse:text-base"
            />
          </label>
          {filter && (count > 0 || only) && (
            <Button
              variant={only ? "secondary" : "outline"}
              aria-pressed={only}
              className="pointer-coarse:h-11"
              onClick={() => {
                setOnly((prev) => !prev);
                setPage(0);
              }}
            >
              {filter.label}{" "}
              <span className="text-muted-foreground tabular-nums">
                {format(count)}
              </span>
            </Button>
          )}
        </div>
      )}
      {rows.length === 0 ? (
        <p role="status" className="border-y py-4 text-sm">
          <Trans>No matches. Change the search or filter.</Trans>
        </p>
      ) : (
        <ul className="divide-y border-y">
          {rows.slice(start, start + pageSize).map(children)}
        </ul>
      )}
      {items.length > pageSize && rows.length > 0 && (
        <div className="flex items-center justify-between pt-2 text-sm text-muted-foreground">
          <span role="status" className="tabular-nums">
            {rows.length > pageSize ? (
              <Trans>
                {from} to {end} of {total}
              </Trans>
            ) : (
              <Trans>
                {total} of {all}
              </Trans>
            )}
          </span>
          {rows.length > pageSize && (
            <div role="group" aria-label={find} className="flex gap-1">
              {[-1, 1].map((step) => (
                <Button
                  key={step}
                  size="sm"
                  variant="ghost"
                  className="pointer-coarse:h-11"
                  disabled={
                    step === -1 ? at === 0 : start + pageSize >= rows.length
                  }
                  onClick={() => {
                    go(at + step);
                  }}
                >
                  {step === -1 ? t`Previous` : t`Next`}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type RowAction = {
  label: string;
  onClick: () => void;
  destructive?: boolean;
  disabled?: boolean;
  opensDialog?: boolean;
};
export function SettingsRow({
  name,
  wrapName = false,
  icon,
  onOpen,
  action,
  menuItems = [],
  children,
}: {
  name: string;
  icon?: ReactNode;
  wrapName?: boolean;
  onOpen: () => void;
  action?: ReactNode;
  menuItems?: RowAction[];
  children: ReactNode;
}) {
  const { t } = useLingui();
  const menu = useItemMenu();
  return (
    <li className="relative flex items-center gap-3 py-3">
      {icon}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <button
          type="button"
          title={name}
          aria-haspopup="dialog"
          onClick={onOpen}
          className={cn(
            "max-w-full self-start rounded-sm text-start font-medium focus-ring outline-none after:absolute after:inset-0 hover:underline",
            wrapName ? "wrap-anywhere" : "truncate",
          )}
        >
          {name}
        </button>
        {children}
      </div>
      {action && <div className="relative">{action}</div>}
      <div className="relative pointer-coarse:[&_button]:size-11">
        <ItemMenu label={t`Actions for ${name}`} control={menu}>
          {[{ label: t`Details`, onClick: onOpen }, ...menuItems].map(
            (item: RowAction) => (
              <MenuItem
                key={item.label}
                disabled={item.disabled}
                variant={item.destructive ? "destructive" : "default"}
                onClick={() => {
                  if (item.opensDialog !== false) {
                    menu.focusOnClose("none");
                    menu.triggerRef.current?.focus();
                  }
                  item.onClick();
                }}
              >
                {item.label}
              </MenuItem>
            ),
          )}
        </ItemMenu>
      </div>
    </li>
  );
}

export function RowText({
  children,
  mono = false,
  wrap = false,
}: {
  children: string;
  mono?: boolean;
  wrap?: boolean;
}) {
  return (
    <span
      title={children}
      className={cn(
        "text-muted-foreground",
        wrap ? "wrap-anywhere" : "truncate",
        mono ? "font-mono text-xs" : "text-sm",
      )}
    >
      {children}
    </span>
  );
}
