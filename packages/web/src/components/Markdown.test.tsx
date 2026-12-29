import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { Markdown } from "@/components/Markdown";
import { ComponentTestingProvider } from "@/components/testUtils";
import { highlightTerms, matchPattern } from "@/lib/searchTerms";

function renderMarkdown(text: string) {
  return render(<Markdown id="message" text={text} />, {
    wrapper: ComponentTestingProvider,
  }).container;
}

class FakeResizeObserver {
  observe() {
    return undefined;
  }
  disconnect() {
    return undefined;
  }
}

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("Markdown", () => {
  it("renders Markdown", () => {
    const container = renderMarkdown("**bold**\n\n- item");

    expect(container.querySelector("strong")).toHaveTextContent("bold");
    expect(container.querySelector("li")).toHaveTextContent("item");
  });

  it("does not render raw HTML", () => {
    const container = renderMarkdown('<b onclick="x()">raw</b> text');

    expect(container.querySelector("b")).toBeNull();
  });

  it("shows the alt text of an image instead of loading it", () => {
    const container = renderMarkdown("![a cat](https://example.com/cat.png)");

    expect(container.querySelector("img")).toBeNull();
    expect(container).toHaveTextContent("a cat");
  });

  it("opens links in a new tab without a referrer", () => {
    const container = renderMarkdown("[site](https://example.com)");

    const link = container.querySelector("a");
    expect(link).toHaveAttribute("href", "https://example.com");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer noopener");
  });

  it("drops script links", () => {
    const container = renderMarkdown("[x](javascript:alert(1))");

    expect(container.querySelector("a")?.getAttribute("href") ?? "").toBe("");
  });

  it("marks the root with its id", () => {
    const container = renderMarkdown("text");

    expect(container.firstElementChild).toHaveAttribute(
      "data-markdown-id",
      "message",
    );
  });

  it("shifts heading levels below the page heading", () => {
    const chat = renderMarkdown("# Title\n\n###### Small");
    expect(chat.querySelector("h2")).toHaveTextContent("Title");
    expect(chat.querySelector("h6")).toHaveTextContent("Small");

    const nested = render(
      <Markdown id="skill" text={"# Title\n\n## Steps"} headingOffset={3} />,
      { wrapper: ComponentTestingProvider },
    ).container;
    expect(nested.querySelector("h4")).toHaveTextContent("Title");
    expect(nested.querySelector("h5")).toHaveTextContent("Steps");
  });

  it("can show relative links as text", () => {
    const container = render(
      <Markdown
        id="skill"
        text={"[guide](references/GUIDE.md) and [site](https://example.com)"}
        relativeLinks="text"
      />,
      { wrapper: ComponentTestingProvider },
    ).container;

    expect(container).toHaveTextContent("guide (references/GUIDE.md)");
    expect(container.querySelector("code")).toHaveTextContent(
      "references/GUIDE.md",
    );
    expect(container.querySelectorAll("a")).toHaveLength(1);
    expect(container.querySelector("a")).toHaveAttribute(
      "href",
      "https://example.com",
    );
  });

  it("renders math between double dollars", () => {
    const container = renderMarkdown(
      "Area $$\\pi r^2$$ here.\n\n$$\nE = mc^2\n$$",
    );

    const math = container.querySelectorAll(".katex");
    expect(math).toHaveLength(2);
    expect(container.querySelector(".katex-display")).not.toBeNull();
    expect(container.querySelector("p")).toHaveTextContent("Area");
  });

  it("renders math with the classes of the bundled KaTeX styles", () => {
    const styles = readFileSync(
      createRequire(import.meta.url).resolve("katex/dist/katex.min.css"),
      "utf8",
    );
    const container = renderMarkdown("$$x_1^2$$");

    const sizing = [...container.querySelectorAll(".katex [class]")]
      .flatMap((element) => [...element.classList])
      .filter((name) => name.endsWith("sizing"));
    expect(sizing).not.toHaveLength(0);
    for (const name of sizing) expect(styles).toContain(`.${name}.`);
  });

  it.each([undefined, { pattern: /flex/giu, current: false }])(
    "marks number columns with the search highlight %o",
    (highlight) => {
      const { container } = render(
        <Markdown
          id="message"
          text={"| Offer | Price |\n| --- | --- |\n| Flex | 12.50 |"}
          highlight={highlight}
        />,
        { wrapper: ComponentTestingProvider },
      );

      expect(
        [...container.querySelectorAll("td")].map((cell) =>
          cell.hasAttribute("data-numeric"),
        ),
      ).toEqual([false, true]);
    },
  );

  it("puts tables, code and block math in scrollers", () => {
    const container = renderMarkdown(
      "| A |\n| --- |\n| 1 |\n\n```\ncode\n```\n\n$$\nx\n$$",
    );

    expect(
      [...container.querySelectorAll(".scroller")].map(
        (scroller) =>
          scroller.firstElementChild?.className ||
          scroller.firstElementChild?.tagName,
      ),
    ).toEqual(["TABLE", "PRE", expect.stringContaining("katex-display")]);
  });

  it("scrolls an inline formula once its text block is too narrow", () => {
    let blockWidth = 600;
    const observers: { sync: () => void; targets: Element[] }[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        targets: Element[] = [];
        constructor(sync: () => void) {
          observers.push({ sync, targets: this.targets });
        }
        observe(target: Element) {
          this.targets.push(target);
        }
        disconnect() {
          return undefined;
        }
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
      () => blockWidth,
    );
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(500);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 500, 20),
    );

    const container = renderMarkdown("Inline **bold $$x^2$$** end.");
    expect(screen.queryByRole("group", { name: "Formula" })).toBeNull();

    blockWidth = 300;
    const paragraph = container.querySelector("p");
    act(() => {
      for (const { sync, targets } of observers) {
        if (paragraph !== null && targets.includes(paragraph)) sync();
      }
    });
    expect(screen.getByRole("group", { name: "Formula" })).toHaveClass(
      "scroller",
    );
    vi.restoreAllMocks();
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  });

  it("names the checkboxes of a task list", () => {
    renderMarkdown("- [x] Order the disk\n- [ ] Copy the photos");

    const [first, second] = screen.getAllByRole("checkbox", { name: "Done" });
    expect(first).toBeChecked();
    expect(second).not.toBeChecked();
  });

  it("keeps single dollars as text", () => {
    const container = renderMarkdown("It costs $5 or $10.");

    expect(container.querySelector(".katex")).toBeNull();
    expect(container).toHaveTextContent("It costs $5 or $10.");
  });

  it("shows an attached image by its file name", () => {
    const files = [
      {
        id: IMAGE_ID,
        name: "route map.png",
        size: 1,
        mediaType: "image/png",
        width: 1600,
        height: 1200,
      },
      {
        id: TEXT_ID,
        name: "notes.txt",
        size: 1,
        mediaType: "text/plain",
        width: null,
        height: null,
      },
    ];
    const container = render(
      <Markdown
        id="message"
        text={"![Route](route%20map.png) ![Notes](notes.txt) ![Other](x.png)"}
        files={files}
      />,
      { wrapper: ComponentTestingProvider },
    ).container;

    const images = container.querySelectorAll("img");
    expect(images).toHaveLength(1);
    expect(images[0]).toHaveAttribute(
      "src",
      `/api/files/${IMAGE_ID}/thumbnail`,
    );
    expect(images[0]).toHaveAttribute("alt", "Route");
    expect(images[0]).toHaveAttribute("width", "1600");
    expect(images[0]).toHaveAttribute("height", "1200");
    expect(images[0]).toHaveStyle({ width: "512px" });
    expect(container).toHaveTextContent("Notes");
    expect(container).toHaveTextContent("Other");
  });

  it("opens an attached image with onOpenFile on a plain click", () => {
    const file = {
      id: IMAGE_ID,
      name: "map.png",
      size: 1,
      mediaType: "image/png",
      width: null,
      height: null,
    };
    const onOpenFile = vi.fn();
    render(
      <Markdown
        id="message"
        text="![Route](map.png)"
        files={[file]}
        onOpenFile={onOpenFile}
      />,
      { wrapper: ComponentTestingProvider },
    );
    const link = screen.getByRole("link", { name: "Route" });

    fireEvent.click(link, { ctrlKey: true });
    expect(onOpenFile).not.toHaveBeenCalled();
    expect(fireEvent.click(link)).toBe(false);
    expect(onOpenFile).toHaveBeenCalledWith(file);
  });

  it("shows an attached image whose name has a colon", () => {
    const files = [
      {
        id: IMAGE_ID,
        name: "chart 12:30.png",
        size: 1,
        mediaType: "image/png",
        width: null,
        height: null,
      },
    ];
    const container = render(
      <Markdown
        id="message"
        text="![Chart](<chart 12:30.png>)"
        files={files}
      />,
      { wrapper: ComponentTestingProvider },
    ).container;

    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      `/api/files/${IMAGE_ID}/thumbnail`,
    );
  });

  it("names an image link by the file name when the alt text is empty", () => {
    const files = [
      {
        id: IMAGE_ID,
        name: "map.png",
        size: 1,
        mediaType: "image/png",
        width: null,
        height: null,
      },
    ];
    const container = render(
      <Markdown id="message" text="![](map.png)" files={files} />,
      { wrapper: ComponentTestingProvider },
    ).container;

    expect(container.querySelector("img")).toHaveAttribute("alt", "map.png");
  });

  it("does not nest a link in an image inside a link", () => {
    const files = [
      {
        id: IMAGE_ID,
        name: "map.png",
        size: 1,
        mediaType: "image/png",
        width: null,
        height: null,
      },
    ];
    const container = render(
      <Markdown
        id="message"
        text="[![Map](map.png)](https://maps.example.com)"
        files={files}
      />,
      { wrapper: ComponentTestingProvider },
    ).container;

    const links = container.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "https://maps.example.com");
    expect(links[0]?.querySelector("img")).not.toBeNull();
  });

  it("shows invalid math as its source", () => {
    const container = renderMarkdown("Before $$\\frac{a$$ after");

    expect(container.querySelector("p")).toHaveTextContent("Before");
    expect(container.querySelector("p")).toHaveTextContent("after");
    expect(container).toHaveTextContent("\\frac{a");
  });
});

describe("Markdown search matches", () => {
  function marked(text: string, query: string, current = false) {
    const pattern = matchPattern(highlightTerms(query));
    const { container } = render(
      <Markdown
        id="message"
        text={text}
        highlight={pattern === undefined ? undefined : { pattern, current }}
      />,
      { wrapper: ComponentTestingProvider },
    );
    return [...container.querySelectorAll("mark")];
  }

  it("marks matches in text, links and emphasis, ignoring case", () => {
    const marks = marked(
      "Call the **Dentist**, see [dentist site](https://example.com).",
      "dentist",
    );

    expect(marks.map((mark) => mark.textContent)).toEqual([
      "Dentist",
      "dentist",
    ]);
    expect(marks[0]?.closest("strong")).not.toBeNull();
    expect(marks[1]?.closest("a")).not.toBeNull();
  });

  it("does not mark code or math", () => {
    const marks = marked(
      "dentist `dentist` $$dentist$$\n\n```\ndentist\n```",
      "dentist",
    );

    expect(marks).toHaveLength(1);
    expect(marks[0]?.closest("code, .katex")).toBeNull();
  });

  it("marks every term and keeps the surrounding text", () => {
    const { container } = render(
      <Markdown
        id="message"
        text="Lunch with 田中 at noon"
        highlight={{
          pattern: matchPattern(highlightTerms("noon 田中 a")) ?? /x/gu,
          current: false,
        }}
      />,
      { wrapper: ComponentTestingProvider },
    );

    expect(
      [...container.querySelectorAll("mark")].map((mark) => mark.textContent),
    ).toEqual(["田中", "noon"]);
    expect(container).toHaveTextContent("Lunch with 田中 at noon");
  });

  it("styles the current match differently", () => {
    const [other] = marked("dentist", "dentist");
    const [current] = marked("dentist", "dentist", true);

    expect(other?.className).not.toBe(current?.className);
    expect(current?.className).toContain("bg-match-current");
  });
});

const IMAGE_ID = "01900003-0000-7000-8000-000000000077";
const TEXT_ID = "01900003-0000-7000-8000-000000000078";
