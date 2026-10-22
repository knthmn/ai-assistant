import { render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { Markdown } from "@/components/Markdown";
import { ComponentTestingProvider } from "@/components/testUtils";

function renderMarkdown(text: string) {
  return render(<Markdown id="message" text={text} />, {
    wrapper: ComponentTestingProvider,
  }).container;
}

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
});
