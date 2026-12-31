import { describe, expect, it, vi } from "vite-plus/test";

import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import {
  movedToNewThread,
  openTargets,
  startedLabels,
  titleMatches,
} from "./moveTargets";

function thread(
  id: string,
  title: string,
  createdAt = new Date(2026, 11, 1, 9, 5),
  archivedAt: Date | null = null,
): ThreadSummaryDto {
  return {
    id,
    title,
    archivedAt,
    createdAt,
    firstMessageId: null,
    lastMessageId: null,
    lastMessageAt: null,
    messageCount: 0,
    unread: false,
    readUpToId: null,
  };
}

const NOW = new Date(2026, 11, 29);

describe("openTargets", () => {
  it("leaves out archived threads and the current one", () => {
    const threads = [
      thread("a", "A"),
      thread("b", "B", NOW, NOW),
      thread("c", "C"),
    ];
    expect(openTargets(threads, "a").map(({ id }) => id)).toEqual(["c"]);
  });
});

describe("titleMatches", () => {
  it("ignores case and outer spaces", () => {
    expect(titleMatches("Kitchen Lights", " kitchen l ")).toBe(true);
    expect(titleMatches("Kitchen Lights", "garden")).toBe(false);
  });
});

describe("startedLabels", () => {
  it("is absent for a title of its own", () => {
    expect(startedLabels([thread("a", "A")], "en", NOW).size).toBe(0);
  });

  it("shows the day for an unnamed thread or a shared title", () => {
    const labels = startedLabels(
      [
        thread("a", ""),
        thread("b", "B"),
        thread("c", "B", new Date(2025, 4, 2)),
      ],
      "en",
      NOW,
    );
    expect(Object.fromEntries(labels)).toEqual({
      a: "Dec 1",
      b: "Dec 1",
      c: "May 2, 2025",
    });
  });

  it("adds the time when the day is the same", () => {
    const labels = startedLabels(
      [thread("a", "A"), thread("b", "A", new Date(2026, 11, 1, 15, 30))],
      "en",
      NOW,
    );
    expect(labels.get("a")).toMatch(/9:05/u);
    expect(labels.get("b")).toMatch(/3:30/u);
  });

  it("does not create formatters per thread", () => {
    const format = vi.spyOn(Intl, "DateTimeFormat");
    const threads = Array.from({ length: 400 }, (_, index) =>
      thread(String(index), "Daily briefing", new Date(2026, 0, index)),
    );
    expect(startedLabels(threads, "en", NOW).size).toBe(400);
    expect(format.mock.calls.length).toBeLessThan(10);
    format.mockRestore();
  });
});

describe("movedToNewThread", () => {
  const input = { from: "main", threadsBefore: new Set(["main", "a"]) };

  it("recognizes a thread that the first try created", () => {
    expect(movedToNewThread({ ...input, locations: ["new", "new"] })).toBe(
      "new",
    );
  });

  it("does not take another place for the new thread", () => {
    for (const locations of [
      ["main", "main"],
      ["a", "a"],
      ["new", "main"],
      [undefined, undefined],
    ]) {
      expect(movedToNewThread({ ...input, locations })).toBeUndefined();
    }
  });
});
