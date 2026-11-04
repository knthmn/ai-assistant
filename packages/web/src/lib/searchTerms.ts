export const TRIGRAM_MIN_LENGTH = 3;

export type SearchTerms = { indexed: string[]; like: string[] };

function length(term: string): number {
  return Array.from(term).length;
}

export function searchTerms(query: string): SearchTerms {
  const terms = query.split(/\s+/u).filter((term) => term !== "");
  const indexed = terms.filter((term) => length(term) >= TRIGRAM_MIN_LENGTH);
  const short = terms.filter((term) => length(term) < TRIGRAM_MIN_LENGTH);
  const meaningful = short.filter((term) => length(term) > 1);
  return {
    indexed,
    like: indexed.length === 0 && meaningful.length === 0 ? short : meaningful,
  };
}

export function highlightTerms(query: string): string[] {
  const { indexed, like } = searchTerms(query);
  return [...new Set([...indexed, ...like])];
}

export function matchPattern(terms: readonly string[]): RegExp | undefined {
  if (terms.length === 0) return undefined;
  const alternatives = [...terms]
    .sort((a, b) => b.length - a.length)
    .map((term) => term.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&"));
  return new RegExp(alternatives.join("|"), "giu");
}

export type TextPart = { text: string; match: boolean };

export function splitMatches(text: string, pattern: RegExp): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const found of text.matchAll(pattern)) {
    const start = found.index;
    const end = start + found[0].length;
    if (end === start) continue;
    if (start > last)
      parts.push({ text: text.slice(last, start), match: false });
    parts.push({ text: found[0], match: true });
    last = end;
  }
  if (last < text.length) parts.push({ text: text.slice(last), match: false });
  return parts;
}
