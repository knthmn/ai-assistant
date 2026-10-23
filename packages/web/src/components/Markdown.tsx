import { cn } from "cn";
import type { ComponentProps } from "react";
import ReactMarkdown, {
  type Components,
  type ExtraProps,
} from "react-markdown";
import remarkGfm from "remark-gfm";

const remarkPlugins = [remarkGfm];

const headingTags = ["h2", "h3", "h4", "h5", "h6"] as const;

function heading(level: number): NonNullable<Components["h1"]> {
  const Tag = headingTags[Math.min(Math.max(level, 2), 6) - 2] ?? "h6";
  return ({ node: _node, children, ...props }) => (
    <Tag {...props}>{children}</Tag>
  );
}

const ABSOLUTE_LINK = /^(?:https?:|mailto:|#)/iu;

const relativeLinksAsText = ({
  node: _node,
  children,
  href,
  ...props
}: ComponentProps<"a"> & ExtraProps) =>
  href === undefined || ABSOLUTE_LINK.test(href) ? (
    baseLink({ children, href, ...props })
  ) : (
    <span>
      {children} (<code>{href}</code>)
    </span>
  );

function createComponents(
  headingOffset: number,
  relativeLinks: "link" | "text",
): Components {
  return {
    ...baseComponents,
    ...(relativeLinks === "text" ? { a: relativeLinksAsText } : {}),
    h1: heading(1 + headingOffset),
    h2: heading(2 + headingOffset),
    h3: heading(3 + headingOffset),
    h4: heading(4 + headingOffset),
    h5: heading(5 + headingOffset),
    h6: heading(6 + headingOffset),
  };
}

function baseLink({ children, href, ...props }: ComponentProps<"a">) {
  return href?.startsWith("#") === true ? (
    <a href={href} {...props}>
      {children}
    </a>
  ) : (
    <a href={href} {...props} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  );
}

const baseComponents: Components = {
  a: ({ node: _node, ...props }: ComponentProps<"a"> & ExtraProps) =>
    baseLink(props),
  img: ({ alt }) => <span>{alt}</span>,
  table: ({ node: _node, ...props }) => (
    <div className="overflow-x-auto">
      <table {...props} />
    </div>
  ),
};

const componentCache = new Map<string, Components>();

function componentsFor(
  headingOffset: number,
  relativeLinks: "link" | "text",
): Components {
  const key = `${String(headingOffset)}:${relativeLinks}`;
  let components = componentCache.get(key);
  if (components === undefined) {
    components = createComponents(headingOffset, relativeLinks);
    componentCache.set(key, components);
  }
  return components;
}

export function Markdown({
  id,
  text,
  headingOffset = 1,
  relativeLinks = "link",
  className,
}: {
  id: string;
  text: string;
  headingOffset?: number;
  relativeLinks?: "link" | "text";
  className?: string;
}) {
  return (
    <div
      data-markdown-id={id}
      className={cn(
        "space-y-3 break-words [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:font-mono [&_code]:text-[0.9em] [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:text-base [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc [&_ul]:pl-5",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        remarkRehypeOptions={{ clobberPrefix: `${id}-` }}
        components={componentsFor(headingOffset, relativeLinks)}
        skipHtml
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
