import { describe, expect, it } from "vite-plus/test";

import { anchorScrollTop, pickAnchor } from "./scrollAnchor";

describe("pickAnchor", () => {
  const boxes = [
    { id: "a", top: -120, bottom: -20 },
    { id: "b", top: -10, bottom: 40 },
    { id: "c", top: 50, bottom: 90 },
  ];

  it("picks the first message that reaches into the view", () => {
    expect(pickAnchor(boxes, 0)).toEqual({ anchorId: "b", offset: -10 });
  });

  it("has no anchor when every message is above the view", () => {
    expect(pickAnchor(boxes, 100)).toBeUndefined();
    expect(pickAnchor([], 0)).toBeUndefined();
  });
});

describe("anchorScrollTop", () => {
  it("puts the anchor back at its offset", () => {
    expect(
      anchorScrollTop({
        scrollTop: 500,
        viewTop: 100,
        anchorTop: 340,
        offset: -10,
      }),
    ).toBe(750);
  });
});
