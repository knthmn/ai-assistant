import { Collapsible } from "@base-ui/react/collapsible";
import { cn } from "cn";
import { ChevronDownIcon, ChevronRightIcon, EllipsisIcon } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useId,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { Menu, MenuPopup, MenuTrigger } from "@/components/ui/menu";

import { type HeadingLevel, headingTags } from "./heading";

export const itemCardClass = "flex flex-col rounded-xl bg-card shadow-sm";

export function ItemCard({
  labelledBy,
  id,
  tabIndex,
  className,
  children,
}: {
  labelledBy: string;
  id?: string;
  tabIndex?: -1;
  className?: string;
  children: ReactNode;
}) {
  return (
    <article
      id={id}
      tabIndex={tabIndex}
      aria-labelledby={labelledBy}
      className={cn(itemCardClass, "gap-4 p-4", className)}
    >
      {children}
    </article>
  );
}

export function ItemTitle({
  id,
  level = 3,
  mono = false,
  badge,
  menu,
  children,
}: {
  id: string;
  level?: HeadingLevel;
  mono?: boolean;
  badge?: ReactNode;
  menu?: ReactNode;
  children: ReactNode;
}) {
  const Heading = headingTags[level];

  return (
    <div className="flex items-start gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Heading id={id} className={itemTitleClass(mono)}>
          {children}
        </Heading>
        {badge === undefined ? null : (
          <div className="flex flex-wrap items-center gap-2">{badge}</div>
        )}
      </div>
      {menu}
    </div>
  );
}

function itemTitleClass(mono: boolean) {
  return mono
    ? "font-mono text-base font-semibold break-all"
    : "text-base font-semibold break-words";
}

export function CollapsibleItem({
  titleId,
  title,
  level = 3,
  mono = false,
  badge,
  status,
  attention = false,
  id,
  menu,
  children,
}: {
  titleId: string;
  title: ReactNode;
  level?: HeadingLevel;
  mono?: boolean;
  badge?: ReactNode;
  status?: ReactNode;
  attention?: boolean;
  id?: string;
  menu?: ReactNode;
  children: ReactNode;
}) {
  const Heading = headingTags[level];
  const statusId = useId();
  const [open, setOpen] = useState(attention);
  const [wasAttention, setWasAttention] = useState(attention);
  if (attention !== wasAttention) {
    setWasAttention(attention);
    if (attention) setOpen(true);
  }

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      render={<article id={id} aria-labelledby={titleId} />}
      className={cn(itemCardClass, "scroll-mt-4")}
    >
      <div className="relative flex min-h-14 items-start gap-3 px-4 py-3.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Heading id={titleId} className={itemTitleClass(mono)}>
            <Collapsible.Trigger
              aria-describedby={status === undefined ? undefined : statusId}
              className="text-start outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
            >
              {title}
            </Collapsible.Trigger>
          </Heading>
          {badge === undefined && status === undefined ? null : (
            <div className="flex flex-wrap items-center gap-2">
              {badge}
              {status === undefined ? null : (
                <span id={statusId} className="flex">
                  {status}
                </span>
              )}
            </div>
          )}
        </div>
        {menu === undefined ? null : (
          <div className="relative z-10 -my-1.5">{menu}</div>
        )}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "pointer-events-none mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </div>
      <Collapsible.Panel className="flex flex-col gap-4 px-4 pb-4">
        {children}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

export function Disclosure({
  summary,
  defaultOpen = false,
  children,
}: {
  summary: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <Collapsible.Root defaultOpen={defaultOpen} className="flex flex-col">
      <Collapsible.Trigger className="group -mx-1 flex min-h-8 items-center gap-1 self-start rounded-md px-1 text-sm font-medium focus-ring outline-none hover:text-foreground">
        <ChevronRightIcon
          aria-hidden
          className="size-4 text-muted-foreground transition-transform duration-150 group-data-[panel-open]:rotate-90 motion-reduce:transition-none"
        />
        {summary}
      </Collapsible.Trigger>
      <Collapsible.Panel className="flex flex-col gap-3 ps-5 pt-2">
        {children}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

export function DetailList({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-[minmax(0,auto)_1fr] gap-x-4 gap-y-1.5 text-sm">
      {children}
    </dl>
  );
}

export function Detail({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

type MenuFocusTarget = RefObject<HTMLElement | null> | "none";

export function useItemMenu() {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const nextFocus = useRef<MenuFocusTarget | null>(null);

  const finalFocus = useCallback(() => {
    const target = nextFocus.current;
    nextFocus.current = null;
    if (target === null) return true;
    if (target === "none") return false;
    return target.current ?? true;
  }, []);

  const focusOnClose = useCallback((target: MenuFocusTarget) => {
    nextFocus.current = target;
  }, []);

  return { triggerRef, finalFocus, focusOnClose };
}

export type ItemMenuControl = ReturnType<typeof useItemMenu>;

export function ItemMenu({
  label,
  control: { triggerRef, finalFocus },
  children,
}: {
  label: string;
  control: ItemMenuControl;
  children: ReactNode;
}) {
  return (
    <Menu>
      <MenuTrigger
        ref={triggerRef}
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-me-1.5 text-muted-foreground"
            aria-label={label}
          />
        }
      >
        <EllipsisIcon aria-hidden className="size-5" />
      </MenuTrigger>
      <MenuPopup finalFocus={finalFocus}>{children}</MenuPopup>
    </Menu>
  );
}
