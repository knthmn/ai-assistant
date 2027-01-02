import { type ReactNode, useId } from "react";

import { type HeadingLevel, headingTags } from "./heading";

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
      className="flex flex-col gap-3 rounded-lg bg-panel p-4"
    >
      <Heading id={titleId} className="text-sm font-semibold text-pretty">
        {title}
      </Heading>
      {children}
    </section>
  );
}

export function Actions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>;
}
