import type { ThreadRef, ThreadSummaryDto } from "@/definitions/thread.defn";

export function openTargets(
  threads: readonly ThreadSummaryDto[],
  current: string,
): ThreadSummaryDto[] {
  return threads.filter(
    (thread) => thread.archivedAt === null && thread.id !== current,
  );
}

export function titleMatches(title: string, query: string): boolean {
  return title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

export function startedLabels(
  threads: readonly ThreadSummaryDto[],
  locale: string,
  now: Date,
): ReadonlyMap<string, string> {
  const formatter = (time: boolean) => {
    const base: Intl.DateTimeFormatOptions = {
      month: "short",
      day: "numeric",
      ...(time ? { hour: "numeric", minute: "2-digit" } : {}),
    };
    const thisYear = new Intl.DateTimeFormat(locale, base);
    const otherYear = new Intl.DateTimeFormat(locale, {
      ...base,
      year: "numeric",
    });
    return (date: Date) =>
      (date.getFullYear() === now.getFullYear() ? thisYear : otherYear).format(
        date,
      );
  };
  const formatDay = formatter(false);
  const formatTime = formatter(true);
  const byTitle = Map.groupBy(threads, (thread) => thread.title);
  const labels = new Map<string, string>();
  for (const [title, twins] of byTitle) {
    if (title !== "" && twins.length === 1) continue;
    const byDay = Map.groupBy(twins, (thread) => formatDay(thread.createdAt));
    for (const [day, sameDay] of byDay) {
      for (const thread of sameDay) {
        labels.set(
          thread.id,
          sameDay.length === 1 ? day : formatTime(thread.createdAt),
        );
      }
    }
  }
  return labels;
}

export function movedToNewThread(input: {
  from: ThreadRef;
  locations: readonly (ThreadRef | undefined)[];
  threadsBefore: ReadonlySet<ThreadRef>;
}): ThreadRef | undefined {
  const { from, locations, threadsBefore } = input;
  const [location] = locations;
  if (location === undefined || location === from) return undefined;
  if (threadsBefore.has(location)) return undefined;
  return locations.every((other) => other === location) ? location : undefined;
}
