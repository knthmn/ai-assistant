import { Link, type LinkProps, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import { type ReactNode, type Ref, useId } from "react";

export function PageHeader({
  title,
  headingId,
  headingRef,
  wide = false,
  children,
}: {
  title: ReactNode;
  headingId?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  wide?: boolean;
  children?: ReactNode;
}) {
  return (
    <header className="bg-background pt-2.5 pb-3 md:pt-6">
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
    <nav
      aria-label={label}
      className="-mx-4 overflow-x-auto border-b px-4 md:mx-0 md:px-0"
    >
      <ul className="flex gap-5">{children}</ul>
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
        className="flex h-11 items-center border-b-2 border-transparent text-sm whitespace-nowrap text-muted-foreground focus-ring outline-none hover:text-foreground focus-visible:ring-inset data-[status=active]:border-primary data-[status=active]:font-semibold data-[status=active]:text-foreground md:pointer-fine:h-10"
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

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={title} headingId={headingId} wide={wide}>
        {tabs}
      </PageHeader>
      <PageBody key={pathname} labelledBy={headingId} wide={wide}>
        {children}
      </PageBody>
    </div>
  );
}

function PageBody({
  labelledBy,
  wide,
  children,
}: {
  labelledBy: string;
  wide: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={labelledBy}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className="min-h-0 flex-1 overflow-y-auto focus-ring outline-none focus-visible:ring-inset"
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
