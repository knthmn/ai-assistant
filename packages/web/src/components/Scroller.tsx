import { cn } from "cn";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

type More = "start" | "end" | "both";

function hiddenSides(element: HTMLElement): More | undefined {
  const start = element.scrollLeft > 1;
  const end =
    element.scrollWidth - element.clientWidth - element.scrollLeft > 1;
  if (start) return end ? "both" : "start";
  return end ? "end" : undefined;
}

function hasWideFormula(element: HTMLElement, block: HTMLElement): boolean {
  return Array.from(element.querySelectorAll(".katex-base")).some(
    (part) => part.getBoundingClientRect().width > block.clientWidth + 1,
  );
}

export function InlineFormulaScroller({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [wide, setWide] = useState(false);
  const [more, setMore] = useState<More>();

  useLayoutEffect(() => {
    const element = ref.current;
    const block = element?.parentElement?.closest<HTMLElement>(
      "p, li, td, th, div, h2, h3, h4, h5, h6",
    );
    if (element === null || block === null || block === undefined) return;
    const sync = () => {
      setWide(hasWideFormula(element, block));
      setMore(hiddenSides(element));
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    observer.observe(block);
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <span
      ref={ref}
      onScroll={(event) => {
        setMore(hiddenSides(event.currentTarget));
      }}
      data-more={more}
      {...(more === undefined
        ? {}
        : { tabIndex: 0, role: "group", "aria-label": label })}
      className={wide ? "scroller scroller-bleed block py-1" : undefined}
    >
      {children}
    </span>
  );
}

export function Scroller({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState<More>();

  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const sync = () => {
      setMore(hiddenSides(element));
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div
      ref={ref}
      onScroll={(event) => {
        setMore(hiddenSides(event.currentTarget));
      }}
      data-more={more}
      {...(more === undefined
        ? {}
        : { tabIndex: 0, role: "group", "aria-label": label })}
      className={cn("scroller", className)}
    >
      {children}
    </div>
  );
}
