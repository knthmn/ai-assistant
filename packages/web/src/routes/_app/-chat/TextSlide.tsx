import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Fragment, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  attachmentUrl,
  TEXT_PREVIEW_MAX_BYTES,
} from "@/definitions/attachment.defn";
import type { MediaItemDto } from "@/definitions/media.defn";
import { formatFileSize } from "@/lib/formatFileSize";

import type { CodeToken } from "./highlight";
import { type CodeLanguage, codeLanguage } from "./previewKind";
import { SLIDE_INSET_CLASS, stopMouseSwipe } from "./slideLayout";

export const HIGHLIGHT_MAX_CHARS = 50_000;
const BINARY_CHECK_CHARS = 8000;

type LoadedText = { text: string } | { binary: true };

async function loadText(
  id: string,
  size: number,
  signal: AbortSignal,
): Promise<LoadedText> {
  if (size === 0) return { text: "" };
  const response = await fetch(attachmentUrl(id), {
    credentials: "same-origin",
    headers: { Range: `bytes=0-${String(TEXT_PREVIEW_MAX_BYTES - 1)}` },
    signal,
  });
  if (response.status === 416) return { text: "" };
  if (!response.ok) {
    throw new Error(`Could not load the file (${String(response.status)})`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer()).subarray(
    0,
    TEXT_PREVIEW_MAX_BYTES,
  );
  const text = new TextDecoder().decode(bytes, { stream: true });
  if (text.slice(0, BINARY_CHECK_CHARS).includes("\u0000")) {
    return { binary: true };
  }
  return { text };
}

async function highlightText(
  text: string | undefined,
  language: CodeLanguage | undefined,
): Promise<CodeToken[][] | null> {
  if (text === undefined || language === undefined) return null;
  return (await import("./highlight")).highlight(text, language);
}

export function TextSlide({
  item,
  active,
}: {
  item: MediaItemDto;
  active: boolean;
}) {
  const { i18n } = useLingui();
  const [started, setStarted] = useState(active);
  if (active && !started) setStarted(true);
  const language = codeLanguage(item.name);
  const file = useQuery({
    queryKey: ["chat", "media", "text", item.id],
    queryFn: ({ signal }) => loadText(item.id, item.size, signal),
    enabled: started,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
  });
  const text =
    file.data !== undefined && "text" in file.data ? file.data.text : undefined;
  const tokens = useQuery({
    queryKey: ["chat", "media", "highlight", item.id],
    queryFn: () => highlightText(text, language),
    enabled:
      text !== undefined &&
      language !== undefined &&
      text.length <= HIGHLIGHT_MAX_CHARS,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
  });
  const truncated = item.size > TEXT_PREVIEW_MAX_BYTES;
  const limit = formatFileSize(TEXT_PREVIEW_MAX_BYTES, i18n.locale);

  return (
    <div
      role="region"
      aria-label={item.name}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      onPointerDown={stopMouseSwipe}
      className={cn(
        "absolute inset-0 touch-pan-y overflow-y-auto overscroll-contain px-3 outline-none focus-ring focus-visible:ring-inset",
        SLIDE_INSET_CLASS,
      )}
    >
      <div className="mx-auto flex max-w-4xl flex-col gap-2">
        {truncated && text !== undefined && (
          <p className="rounded-lg bg-warning-muted px-3 py-2 text-sm text-warning-foreground">
            <Trans>
              Only the first {limit} of this file is shown. Download the file to
              see all of it.
            </Trans>
          </p>
        )}
        {file.isError ? (
          <div className="flex items-center gap-2 text-sm">
            <p className="text-destructive">
              <Trans>Could not load the file.</Trans>
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void file.refetch();
              }}
            >
              <Trans>Retry</Trans>
            </Button>
          </div>
        ) : file.data === undefined ? (
          <p className="text-sm text-muted-foreground">
            <Trans>Loading the file…</Trans>
          </p>
        ) : !("text" in file.data) ? (
          <p className="text-sm text-muted-foreground">
            <Trans>This file is not text. Download it to open it.</Trans>
          </p>
        ) : (
          <pre className="rounded-xl bg-card p-4 font-mono text-sm break-words whitespace-pre-wrap text-card-foreground shadow-sm select-text">
            <code>
              {tokens.data === undefined || tokens.data === null ? (
                file.data.text
              ) : (
                <HighlightedLines lines={tokens.data} />
              )}
            </code>
          </pre>
        )}
      </div>
    </div>
  );
}

function HighlightedLines({ lines }: { lines: CodeToken[][] }) {
  return lines.map((line, lineIndex) => (
    <Fragment key={lineIndex}>
      {lineIndex > 0 && "\n"}
      {line.map((token, tokenIndex) => (
        <span
          key={tokenIndex}
          style={
            {
              "--code-light": token.light,
              "--code-dark": token.dark,
            } as React.CSSProperties
          }
          className="text-(--code-light) dark:text-(--code-dark)"
        >
          {token.content}
        </span>
      ))}
    </Fragment>
  ));
}
