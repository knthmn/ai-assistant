import "katex/dist/katex.min.css";
import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { type ComponentProps, createContext, memo, use, useMemo } from "react";
import ReactMarkdown, {
  type Components,
  defaultUrlTransform,
  type ExtraProps,
  type Options,
  type UrlTransform,
} from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

import { AttachmentImageLink } from "@/components/AttachmentImageLink";
import { InlineFormulaScroller, Scroller } from "@/components/Scroller";
import {
  type SearchHighlight,
  searchMatchClass,
} from "@/components/SearchMatches";
import {
  type AttachmentDto,
  isInlineImage,
} from "@/definitions/attachment.defn";
import { findImageFile, MATH_OPTIONS } from "@/lib/markdownImages";
import { rehypeSearchMatches } from "@/lib/rehypeSearchMatches";
import { rehypeTableColumns } from "@/lib/rehypeTableColumns";

const remarkPlugins: Options["remarkPlugins"] = [
  remarkGfm,
  [remarkMath, MATH_OPTIONS],
];
const katexPlugin: NonNullable<Options["rehypePlugins"]>[number] = [
  rehypeKatex,
  { throwOnError: false },
];
const rehypePlugins: Options["rehypePlugins"] = [
  katexPlugin,
  rehypeTableColumns,
];

const urlTransform: UrlTransform = (url, key, node) =>
  node.tagName === "img" && key === "src" ? url : defaultUrlTransform(url);

const FilesContext = createContext<{
  files: readonly AttachmentDto[];
  onOpenFile: ((file: AttachmentDto) => void) | undefined;
}>({ files: [], onOpenFile: undefined });
const InLinkContext = createContext(false);
const InDisplayFormulaContext = createContext(false);

function MarkdownImage({ src, alt }: ComponentProps<"img"> & ExtraProps) {
  const { files, onOpenFile } = use(FilesContext);
  const inLink = use(InLinkContext);
  const file = typeof src === "string" ? findImageFile(files, src) : undefined;
  if (file === undefined || !isInlineImage(file.mediaType)) {
    return <span>{alt}</span>;
  }
  return (
    <AttachmentImageLink
      file={file}
      alt={alt || file.name}
      variant="inline"
      linked={!inLink}
      onOpen={
        onOpenFile === undefined
          ? undefined
          : () => {
              onOpenFile(file);
            }
      }
    />
  );
}

function MarkdownTable({
  node: _node,
  ...props
}: ComponentProps<"table"> & ExtraProps) {
  const { t } = useLingui();
  return (
    <Scroller label={t`Table`} className="scroller-bleed">
      <table {...props} />
    </Scroller>
  );
}

function MarkdownCode({
  node: _node,
  ...props
}: ComponentProps<"pre"> & ExtraProps) {
  const { t } = useLingui();
  return (
    <div className="overflow-hidden rounded-lg bg-secondary">
      <Scroller label={t`Code`} className="[--fade:0.875rem]">
        <pre {...props} />
      </Scroller>
    </div>
  );
}

function MarkdownSpan({
  node: _node,
  className,
  ...props
}: ComponentProps<"span"> & ExtraProps) {
  const { t } = useLingui();
  const inDisplayFormula = use(InDisplayFormulaContext);
  if (className === "katex" && !inDisplayFormula) {
    return (
      <InlineFormulaScroller label={t`Formula`}>
        <span className={className} {...props} />
      </InlineFormulaScroller>
    );
  }
  if (className !== "katex-display") {
    return <span className={className} {...props} />;
  }
  return (
    <Scroller label={t`Formula`} className="scroller-bleed">
      <InDisplayFormulaContext value>
        <span className="katex-display m-0! w-max min-w-full py-1" {...props} />
      </InDisplayFormulaContext>
    </Scroller>
  );
}

function MarkdownCheckbox({
  node: _node,
  ...props
}: ComponentProps<"input"> & ExtraProps) {
  const { t } = useLingui();
  return <input {...props} aria-label={t`Done`} />;
}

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
  const content = <InLinkContext value>{children}</InLinkContext>;
  return href?.startsWith("#") === true ? (
    <a href={href} {...props}>
      {content}
    </a>
  ) : (
    <a href={href} {...props} target="_blank" rel="noreferrer noopener">
      {content}
    </a>
  );
}

const baseComponents: Components = {
  a: ({ node: _node, ...props }: ComponentProps<"a"> & ExtraProps) =>
    baseLink(props),
  img: MarkdownImage,
  table: MarkdownTable,
  pre: MarkdownCode,
  span: MarkdownSpan,
  input: MarkdownCheckbox,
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

const NO_FILES: readonly AttachmentDto[] = [];

export const Markdown = memo(function Markdown({
  id,
  text,
  headingOffset = 1,
  relativeLinks = "link",
  files = NO_FILES,
  onOpenFile,
  highlight,
  className,
}: {
  id: string;
  text: string;
  headingOffset?: number;
  relativeLinks?: "link" | "text";
  files?: readonly AttachmentDto[];
  onOpenFile?: ((file: AttachmentDto) => void) | undefined;
  highlight?: SearchHighlight | undefined;
  className?: string;
}) {
  const filesContext = useMemo(
    () => ({ files, onOpenFile }),
    [files, onOpenFile],
  );
  const pattern = highlight?.pattern;
  const current = highlight?.current === true;
  const plugins = useMemo<Options["rehypePlugins"]>(
    () =>
      pattern === undefined
        ? rehypePlugins
        : [
            [
              rehypeSearchMatches,
              { pattern, className: searchMatchClass(current) },
            ],
            katexPlugin,
            rehypeTableColumns,
          ],
    [pattern, current],
  );
  return (
    <div data-markdown-id={id} className={cn("markdown", className)}>
      <FilesContext value={filesContext}>
        <ReactMarkdown
          remarkPlugins={remarkPlugins}
          rehypePlugins={plugins}
          urlTransform={urlTransform}
          remarkRehypeOptions={{ clobberPrefix: `${id}-` }}
          components={componentsFor(headingOffset, relativeLinks)}
          skipHtml
        >
          {text}
        </ReactMarkdown>
      </FilesContext>
    </div>
  );
});
