import { splitMatches } from "@/lib/searchTerms";

export type SearchHighlight = { pattern: RegExp; current: boolean };

export function messageHighlight(
  pattern: RegExp | undefined,
  currentId: string | undefined,
  messageId: string,
): SearchHighlight | undefined {
  return pattern === undefined
    ? undefined
    : { pattern, current: messageId === currentId };
}

export function searchMatchClass(current: boolean): string {
  return current
    ? "rounded-xs bg-match-current text-match-current-foreground outline-2 outline-match-current-foreground/50"
    : "rounded-xs bg-match text-match-foreground";
}

export function HighlightedText({
  text,
  highlight,
}: {
  text: string;
  highlight: SearchHighlight | undefined;
}) {
  if (highlight === undefined) return text;
  return splitMatches(text, highlight.pattern).map((part, index) =>
    part.match ? (
      <mark
        key={index}
        data-search-match=""
        className={searchMatchClass(highlight.current)}
      >
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}
