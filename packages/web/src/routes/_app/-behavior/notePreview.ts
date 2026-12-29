import type { MemoryEntryDto } from "@/definitions/memory.defn";

function excerptStart(text: string, at: number, context: number) {
  const start = Math.max(0, at - context);
  const space = text.lastIndexOf(" ", start);
  return space >= start - 8 ? space + 1 : start;
}

export function prepareNotes(notes: readonly MemoryEntryDto[]) {
  const entries = notes.map((note) => ({
    note,
    text: note.content.replaceAll(/\s+/gu, " "),
  }));
  const sorted = [...new Set(entries.map((entry) => entry.text))].sort();
  const prefixes = new Map<string, number>();
  let previous = 0;
  for (const [index, text] of sorted.entries()) {
    const next = sorted[index + 1];
    let common = 0;
    if (next !== undefined) {
      while (common < text.length && text[common] === next[common]) common++;
    }
    prefixes.set(text, Math.max(previous, common));
    previous = common;
  }
  return entries.map(({ note, text }) => ({
    note,
    text,
    common: prefixes.get(text) ?? 0,
  }));
}

export function notePreview(
  { text, common }: { text: string; common: number },
  query: string,
  wide: boolean,
) {
  const limit = wide ? 140 : 50;
  const index =
    query === "" ? 0 : text.toLowerCase().indexOf(query.toLowerCase());
  const matchEnd = index + query.length;
  if (common < limit || matchEnd > common) {
    const from = index < limit ? 0 : excerptStart(text, index, wide ? 40 : 16);
    return {
      snippet: from === 0 ? text : `… ${text.slice(from).toWellFormed()}`,
      match: query,
    };
  }
  const budget = wide ? 90 : 36;
  const start = matchEnd > budget ? index : 0;
  const end = Math.min(
    start + budget,
    Math.max(start + (wide ? 80 : 22), matchEnd),
  );
  const space = text.lastIndexOf(" ", end);
  const cut = space >= Math.max(matchEnd, end - 10) ? space : end;
  const suffix = excerptStart(
    text,
    common,
    Math.min(wide ? 40 : 20, limit - (cut - start)),
  );
  const prefix = text.slice(start, cut).trimEnd();
  const snippet =
    suffix <= cut ? text.slice(start) : `${prefix}… ${text.slice(suffix)}`;
  const match = cut < matchEnd ? prefix : query;
  return {
    snippet: `${start === 0 ? "" : "… "}${snippet.toWellFormed()}`,
    match: match.toWellFormed(),
  };
}
