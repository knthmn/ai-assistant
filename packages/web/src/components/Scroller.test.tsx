import { fireEvent, render } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { Scroller } from "./Scroller";

class FakeResizeObserver {
  observe() {
    return undefined;
  }
  disconnect() {
    return undefined;
  }
}

function renderScroller(scrollWidth: number) {
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(
    scrollWidth,
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
  const { container } = render(
    <Scroller label="Table">
      <p>Wide</p>
    </Scroller>,
    { wrapper: ComponentTestingProvider },
  );
  const scroller = container.firstElementChild;
  if (!(scroller instanceof HTMLElement)) throw new Error("no scroller");
  return scroller;
}

describe("Scroller", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("is a plain container when the content fits", () => {
    const scroller = renderScroller(101);

    expect(scroller).not.toHaveAttribute("data-more");
    expect(scroller).not.toHaveAttribute("tabindex");
  });

  it("can be focused and marks the sides where the content continues", () => {
    const scroller = renderScroller(300);

    expect(scroller).toHaveAttribute("tabindex", "0");
    expect(scroller).toHaveAccessibleName("Table");
    expect(scroller).toHaveAttribute("data-more", "end");

    fireEvent.scroll(scroller, { target: { scrollLeft: 50 } });
    expect(scroller).toHaveAttribute("data-more", "both");

    fireEvent.scroll(scroller, { target: { scrollLeft: 200 } });
    expect(scroller).toHaveAttribute("data-more", "start");
  });
});
