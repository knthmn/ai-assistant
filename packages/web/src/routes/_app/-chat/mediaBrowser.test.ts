import { describe, expect, it } from "vite-plus/test";

import {
  activeFilterCount,
  browserQuery,
  groupByMonth,
  viewerList,
} from "./mediaBrowser";

describe("browserQuery", () => {
  it("turns the URL filters into a query with local day bounds", () => {
    expect(
      browserQuery({
        scope: "all",
        q: "  report ",
        sender: "assistant",
        from: "2025-03-01",
        to: "2025-03-31",
      }),
    ).toEqual({
      scope: "all",
      query: "report",
      author: "assistant",
      from: new Date(2025, 2, 1),
      to: new Date(2025, 3, 1),
    });
    expect(browserQuery({ q: " " })).toEqual({ scope: "main" });
  });
});

describe("viewerList", () => {
  it("uses the kinds of the tab and the type filter", () => {
    expect(viewerList({})).toMatchObject({ kinds: ["image", "video"] });
    expect(viewerList({ tab: "docs", type: "pdf" })).toMatchObject({
      kinds: ["pdf"],
    });
    expect(viewerList({ tab: "docs" })).toMatchObject({
      kinds: ["pdf", "text", "audio", "other"],
    });
    expect(viewerList({ tab: "links" })).toBeUndefined();
  });
});

describe("activeFilterCount", () => {
  it("counts the type only on the Docs tab", () => {
    expect(activeFilterCount({ type: "pdf" })).toBe(0);
    expect(
      activeFilterCount({ tab: "docs", type: "pdf", scope: "all", to: "x" }),
    ).toBe(3);
  });
});

describe("groupByMonth", () => {
  it("groups items by local month in their order", () => {
    const items = [
      { id: "a", createdAt: new Date(2025, 2, 31, 23, 30) },
      { id: "b", createdAt: new Date(2025, 2, 1) },
      { id: "c", createdAt: new Date(2025, 1, 28) },
    ];

    expect(
      groupByMonth(items).map((group) => ({
        date: group.date,
        ids: group.items.map((item) => item.id),
      })),
    ).toEqual([
      { date: new Date(2025, 2, 1), ids: ["a", "b"] },
      { date: new Date(2025, 1, 1), ids: ["c"] },
    ]);
  });
});
