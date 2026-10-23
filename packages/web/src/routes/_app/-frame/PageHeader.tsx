import { Link, type LinkProps, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import { type ReactNode, type Ref, type UIEvent, useId, useState } from "react";

export function PageHeader({
  title,
  headingId,
  headingRef,
  raised = false,
  wide = false,
  children,
}: {
  title: ReactNode;
  headingId?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  raised?: boolean;
  wide?: boolean;
  children?: ReactNode;
}) {
  return (
    <header
      className={cn(
        "relative z-10 bg-background pt-2.5 pb-3 transition-shadow duration-150 md:pt-6 md:pb-4",
        raised && "shadow-bar",
      )}
    >
      <div
        className={cn(
          "mx-auto flex flex-col gap-3 px-4 md:px-6",
          !wide && "max-w-4xl",
        )}
      >
        <h1
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className="flex min-h-11 items-center ps-14 text-xl font-semibold text-balance outline-none md:min-h-0 md:ps-0 md:text-2xl"
        >
          {title}
        </h1>
        {children}
      </div>
    </header>
  );
}

export function PageTabs({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <nav aria-label={label} className="-m-1 overflow-x-auto p-1">
      <ul className="inline-flex gap-1 rounded-xl bg-muted p-1">{children}</ul>
    </nav>
  );
}

export function PageTab({
  to,
  children,
}: {
  to: NonNullable<LinkProps["to"]>;
  children: ReactNode;
}) {
  return (
    <li>
      <Link
        to={to}
        className="flex h-10 items-center rounded-lg px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-[background-color,box-shadow,color] duration-100 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-[status=active]:bg-card data-[status=active]:text-foreground data-[status=active]:shadow-sm md:h-8"
      >
        {children}
      </Link>
    </li>
  );
}

export function TabbedPage({
  title,
  tabs,
  wide = false,
  children,
}: {
  title: ReactNode;
  tabs: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  const headingId = useId();
  const pathname = useLocation({ select: (location) => location.pathname });
  const [scrolled, setScrolled] = useState(false);
  const [scrolledPath, setScrolledPath] = useState(pathname);
  if (scrolledPath !== pathname) {
    setScrolledPath(pathname);
    setScrolled(false);
  }

  function handleScroll(event: UIEvent<HTMLElement>) {
    setScrolled(event.currentTarget.scrollTop > 0);
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={title}
        headingId={headingId}
        raised={scrolled}
        wide={wide}
      >
        {tabs}
      </PageHeader>
      <PageBody
        key={pathname}
        labelledBy={headingId}
        wide={wide}
        onScroll={handleScroll}
      >
        {children}
      </PageBody>
    </div>
  );
}

function PageBody({
  labelledBy,
  wide,
  onScroll,
  children,
}: {
  labelledBy: string;
  wide: boolean;
  onScroll: (event: UIEvent<HTMLElement>) => void;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={labelledBy}
      onScroll={onScroll}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className="min-h-0 flex-1 overflow-y-auto outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
    >
      <div
        className={cn(
          "mx-auto flex flex-col gap-6 px-4 pt-3 pb-6 md:px-6",
          !wide && "max-w-4xl",
        )}
      >
        {children}
      </div>
    </section>
  );
}
