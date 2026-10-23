import { Collapsible } from "@base-ui/react/collapsible";
import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  type LucideIcon,
} from "lucide-react";
import {
  type ReactNode,
  type Ref,
  type RefObject,
  useCallback,
  useId,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { Menu, MenuPopup, MenuTrigger } from "@/components/ui/menu";

type HeadingLevel = 3 | 4 | 5;

const headingTags = { 3: "h3", 4: "h4", 5: "h5" } as const;

export const textLinkClass =
  "inline-flex min-h-6 items-center gap-1 font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring";

export function SettingsSection({
  title,
  description,
  headingRef,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-5 border-t pt-8 first:border-t-0 first:pt-0"
    >
      <div className="flex flex-col gap-1">
        <h2
          id={headingId}
          ref={headingRef}
          tabIndex={headingRef === undefined ? undefined : -1}
          className="text-lg font-semibold text-balance outline-none"
        >
          {title}
        </h2>
        {description === undefined ? null : (
          <p className="max-w-prose text-sm text-pretty text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {children}
    </section>
  );
}

export function LoadState({
  failed,
  retrying = false,
  onRetry,
  loading,
  error,
}: {
  failed: boolean;
  retrying?: boolean;
  onRetry: () => void;
  loading: ReactNode;
  error: ReactNode;
}) {
  return (
    <div role="status" className="flex flex-col items-start gap-3 text-sm">
      {failed ? (
        <>
          <p className="text-destructive">{error}</p>
          <Button
            type="button"
            variant="outline"
            isPending={retrying}
            onClick={onRetry}
          >
            <Trans>Try again</Trans>
          </Button>
        </>
      ) : (
        <p className="text-muted-foreground">{loading}</p>
      )}
    </div>
  );
}

export function EmptyState({
  children,
  action = <TalkToAssistantLink />,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-xl bg-muted/60 p-4 text-sm">
      <p className="max-w-prose text-pretty text-muted-foreground">
        {children}
      </p>
      {action}
    </div>
  );
}

export function TalkToAssistantLink() {
  return (
    <Link to="/" className={textLinkClass}>
      <Trans>Talk to the assistant</Trans>
    </Link>
  );
}

export function ItemList({
  label,
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return (
    <ul aria-label={label} className="flex flex-col gap-3">
      {children}
    </ul>
  );
}

export function ItemGroup({
  title,
  children,
}: {
  title: ReactNode;
  children: ReactNode;
}) {
  const id = useId();

  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3
        id={id}
        className="text-sm font-semibold break-words text-muted-foreground"
      >
        {title}
      </h3>
      <ItemList>{children}</ItemList>
    </section>
  );
}

const itemCardClass = "flex flex-col rounded-xl bg-card shadow-sm";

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
      <Collapsible.Trigger className="group -mx-1 flex min-h-8 items-center gap-1 self-start rounded-md px-1 text-sm font-medium outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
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

export function CodeBadge({ children }: { children: ReactNode }) {
  return (
    <code className="inline-flex min-h-6 items-center rounded-md bg-muted px-1.5 py-1 font-mono text-xs leading-4 font-normal break-all text-muted-foreground">
      {children}
    </code>
  );
}

const statusToneClass = {
  neutral: "bg-muted text-muted-foreground",
  success: "bg-emerald-500/15 text-emerald-900 dark:text-emerald-100",
  attention: "bg-amber-500/15 text-amber-900 dark:text-amber-100",
  error: "bg-destructive/10 text-red-800 dark:text-red-100",
} as const;

export function StatusBadge({
  id,
  tone = "neutral",
  icon: Icon,
  children,
}: {
  id?: string;
  tone?: keyof typeof statusToneClass;
  icon?: LucideIcon;
  children: ReactNode;
}) {
  return (
    <span
      id={id}
      className={cn(
        "inline-flex min-h-6 shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs leading-4 font-medium whitespace-nowrap",
        statusToneClass[tone],
      )}
    >
      {Icon === undefined ? null : (
        <Icon aria-hidden className="size-3.5 shrink-0" />
      )}
      {children}
    </span>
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

export function ItemSubheading({
  id,
  level = 4,
  children,
}: {
  id?: string;
  level?: HeadingLevel;
  children: ReactNode;
}) {
  const Heading = headingTags[level];

  return (
    <Heading id={id} className="text-sm font-semibold text-muted-foreground">
      {children}
    </Heading>
  );
}

export function InsetPanel({
  title,
  level = 4,
  children,
}: {
  title: ReactNode;
  level?: HeadingLevel;
  children: ReactNode;
}) {
  const titleId = useId();
  const Heading = headingTags[level];

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-lg bg-muted/70 p-4"
    >
      <Heading id={titleId} className="text-sm font-semibold text-pretty">
        {title}
      </Heading>
      {children}
    </section>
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
            className="-me-1.5 rounded-full text-muted-foreground"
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

export function Actions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>;
}

export function StatusMessage({
  ref,
  tone = "muted",
  children,
}: {
  ref?: Ref<HTMLParagraphElement>;
  tone?: "muted" | "error";
  children: ReactNode;
}) {
  return (
    <p
      ref={ref}
      tabIndex={-1}
      role="status"
      className={cn(
        "text-sm outline-none empty:sr-only",
        tone === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {children}
    </p>
  );
}

export function Field({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-1.5">{children}</div>;
}

export function FieldLabel({
  htmlFor,
  children,
}: {
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <label htmlFor={htmlFor} className="text-sm font-medium">
      {children}
    </label>
  );
}

export function FieldHelp({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  return (
    <p id={id} className="text-sm text-pretty text-muted-foreground">
      {children}
    </p>
  );
}

export function FieldError({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  return (
    <p id={id} className="text-sm text-destructive">
      {children}
    </p>
  );
}
