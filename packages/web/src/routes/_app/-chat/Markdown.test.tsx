import { render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { Markdown } from "./Markdown";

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
});
