import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { ThreadSummaryDto } from "@/definitions/thread.defn";

function sharedStart(name: string[], other: string | undefined) {
  if (other === undefined) return 0;
  let index = 0;
  for (const character of other) {
    if (name[index] !== character) break;
    index++;
  }
  return index;
}

function difference(title: string, titles: string[], index: number) {
  const name = Array.from(title);
  const shared = Math.max(
    sharedStart(name, titles[index - 1]),
    sharedStart(name, titles[index + 1]),
  );
  const word = name.lastIndexOf(" ", shared) + 1;
  return { name, shared, start: Math.max(shared - 6, word) };
}

function shortTitles(threads: readonly ThreadSummaryDto[]) {
  const titles = [...new Set(threads.map((thread) => thread.title))].sort();
  const shortened = new Map<string, string>();
  const groups = new Map<string, string[]>();
  for (const [i, title] of titles.entries()) {
    const { name, shared, start } = difference(title, titles, i);
    if (shared < 30) continue;
    const short = `${name.slice(0, 20).join("").trimEnd()}… ${name.slice(start).join("")}`;
    const group = groups.get(short);
    if (group === undefined) groups.set(short, [title]);
    else group.push(title);
  }
  for (const [short, group] of groups) {
    for (const [i, title] of group.entries()) {
      if (group.length === 1) shortened.set(title, short);
      else {
        const { name, start, shared } = difference(title, group, i);
        const detail = name
          .slice(start, shared + 6)
          .join("")
          .trim();
        const tail = short.slice(short.lastIndexOf("… ") + 2);
        shortened.set(
          title,
          `${name.slice(0, 12).join("").trimEnd()}… ${detail}… ${tail}`,
        );
      }
    }
  }
  const seen = new Map<string, string>();
  for (const [title, label] of shortened) {
    const previous = seen.get(label);
    if (previous === undefined) seen.set(label, title);
    else {
      shortened.delete(previous);
      shortened.delete(title);
    }
  }
  return shortened;
}

export function threadLabels(threads: readonly ThreadSummaryDto[], i18n: I18n) {
  const titles = shortTitles(threads);
  const days = new Map<string, number>();
  for (const thread of threads) {
    if (thread.title !== "") continue;
    const day = thread.createdAt.toDateString();
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  return (thread: ThreadSummaryDto) => {
    if (thread.title !== "")
      return {
        title: thread.title,
        short: titles.get(thread.title) ?? thread.title,
      };
    const title = i18n._(msg`Unnamed thread`);
    const date = thread.createdAt;
    const sameYear = date.getFullYear() === new Date().getFullYear();
    const sameDay = (days.get(date.toDateString()) ?? 0) > 1;
    const when = new Intl.DateTimeFormat(i18n.locale, {
      month: "short",
      day: "numeric",
      ...(!sameYear && { year: "numeric" }),
      ...(sameDay && { hour: "numeric", minute: "2-digit" }),
    }).format(date);
    return { title, short: title, started: i18n._(msg`Started ${when}`) };
  };
}
