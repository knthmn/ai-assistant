import { Readability } from "@mozilla/readability";
import { describe, expect, it, vi } from "vite-plus/test";

import { WebError } from "@/server/web/errors";
import { extractPage } from "@/server/web/extractPage";

const encode = (value: string) => new TextEncoder().encode(value);

function extract(
  body: string,
  contentType = "text/html; charset=utf-8",
  inputTruncated = false,
) {
  return extractPage({
    url: "https://example.com/docs/page",
    body: encode(body),
    contentType,
    inputTruncated,
  });
}

describe("extractPage", () => {
  it("extracts a readable article as GFM Markdown", () => {
    const repeatedText =
      "This is useful article text with enough detail for readable extraction. ".repeat(
        12,
      );
    const result = extract(`
      <!doctype html>
      <html>
        <head><title>Fallback title</title></head>
        <body>
          <nav>Site navigation</nav>
          <article>
            <h1>Article heading</h1>
            <p>${repeatedText}</p>
            <p><a href="../source?q=1">Source</a></p>
            <ul><li>First item</li><li>Second item</li></ul>
            <table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>alpha</td><td>1</td></tr></tbody></table>
            <pre><code class="language-ts">const value = 1;</code></pre>
          </article>
        </body>
      </html>
    `);

    expect(result).toMatchObject({
      url: "https://example.com/docs/page",
      title: "Fallback title",
      contentType: "text/html",
      truncated: false,
    });
    expect(result.content).toContain("## Article heading");
    expect(result.content).toContain(
      "[Source](https://example.com/source?q=1)",
    );
    expect(result.content).toContain("| Name | Value |");
    expect(result.content).toContain("```\nconst value = 1;\n```");
    expect(result.content).toMatch(/-\s+First item/);
    expect(result.content).not.toContain("Site navigation");
  });

  it("falls back to cleaned main content", () => {
    vi.spyOn(Readability.prototype, "parse").mockReturnValueOnce(null);

    const result = extract(`
      <html><head><title>Reference</title></head><body>
        <nav>Navigation</nav>
        <main>
          <h1>API reference</h1>
          <form><label>Search <input></label></form>
          <p>Choose the <code>read</code> method.</p>
        </main>
      </body></html>
    `);

    expect(result.title).toBe("Reference");
    expect(result.content).toContain("# API reference");
    expect(result.content).toContain("Choose the `read` method.");
    expect(result.content).not.toContain("Navigation");
    expect(result.content).not.toContain("Search");
  });

  it("ignores base tags and strips unsafe links", () => {
    const result = extract(`
      <base href="https://attacker.example/">
      <main>
        <h1>Links</h1>
        <p><a href="next">Next</a></p>
        <p><a href="javascript:alert(1)">Unsafe</a></p>
        <p><a href="https://user:secret@example.net/private">Credentials</a></p>
      </main>
    `);

    expect(result.content).toContain("[Next](https://example.com/docs/next)");
    expect(result.content).toContain("Unsafe");
    expect(result.content).not.toContain("javascript:");
    expect(result.content).toContain("Credentials");
    expect(result.content).not.toContain("secret");
    expect(result.content).not.toContain("attacker.example");
  });

  it("decodes HTML entities and preserves Unicode", () => {
    const result = extract(
      "<main><h1>Caf&eacute; &amp; tea</h1><p>日本語 and naïve text.</p></main>",
    );

    expect(result.content).toContain("Café & tea");
    expect(result.content).toContain("日本語 and naïve text.");
  });

  it("does not execute scripts or load subresources", () => {
    const result = extract(`
      <main><h1>Safe page</h1><p>Visible text</p></main>
      <script>document.querySelector("main").append("SCRIPT_EXECUTED")</script>
      <script src="https://invalid.example/script.js"></script>
      <img src="https://invalid.example/image.png">
    `);

    expect(result.content).toContain("Visible text");
    expect(result.content).not.toContain("SCRIPT_EXECUTED");
    expect(result.content).not.toContain("script.js");
  });

  it("limits the number of DOM elements", () => {
    const elements = Array.from(
      { length: 50_005 },
      (_, index) => `<i>${index === 50_004 ? "LAST_ELEMENT" : "x"}</i>`,
    ).join("");
    const result = extract(`<main><h1>Large document</h1>${elements}</main>`);

    expect(result.content).not.toContain("LAST_ELEMENT");
  });

  it.each([
    ["text/plain", "first\nsecond  \n"],
    ["text/markdown", "# Heading\n\n[link](./relative)\n"],
    ["application/json", '{"value": 1, "items": [1, 2]}\n'],
    ["application/problem+json", '{"detail":"not reformatted"}'],
  ])("returns %s content without changing it", (contentType, content) => {
    const result = extract(content, contentType);

    expect(result.content).toBe(content);
    expect(result.contentType).toBe(contentType);
    expect(result.title).toBeUndefined();
    expect(result.truncated).toBe(false);
  });

  it("decodes a supported declared charset", () => {
    const result = extractPage({
      url: "https://example.com/text",
      body: Uint8Array.from([0x80, 0x20, 0x63, 0x61, 0x66, 0xe9]),
      contentType: 'Text/Plain; charset="windows-1252"',
      inputTruncated: false,
    });

    expect(result.content).toBe("€ café");
    expect(result.contentType).toBe("text/plain");
  });

  it("returns empty supported responses", () => {
    expect(extract("", "text/plain").content).toBe("");
    expect(extract("", "application/json").content).toBe("");
    expect(extract("", "text/html").content).toBe("");
  });

  it("marks downloaded input truncation separately", () => {
    const result = extract("partial response", "text/plain", true);

    expect(result.truncated).toBe(true);
    expect(result.content).toContain("partial response");
    expect(result.content).toContain("truncated while it was downloaded");
    expect(result.content).not.toContain("50 KiB output limit");
  });

  it("caps output at 50 KiB on a UTF-8 boundary", () => {
    const result = extract("é".repeat(30_000), "text/plain");

    expect(new TextEncoder().encode(result.content).length).toBeLessThanOrEqual(
      50 * 1024,
    );
    expect(result.content).not.toContain("�");
    expect(result.content).toContain("50 KiB output limit");
    expect(result.content).not.toContain("truncated while it was downloaded");
    expect(result.truncated).toBe(true);
  });

  it("reports both input and output truncation", () => {
    const result = extract("x".repeat(60_000), "text/plain", true);

    expect(new TextEncoder().encode(result.content).length).toBeLessThanOrEqual(
      50 * 1024,
    );
    expect(result.content).toContain("truncated while it was downloaded");
    expect(result.content).toContain("50 KiB output limit");
    expect(result.truncated).toBe(true);
  });

  it.each(["", "application/octet-stream", "image/png", "not-a-type"])(
    "rejects the unsupported content type %j with a safe error",
    (contentType) => {
      expect(() => extract("content", contentType)).toThrow(
        new WebError(
          "UNSUPPORTED_CONTENT",
          "The response content type is not supported.",
        ),
      );
    },
  );

  it("rejects unsupported character encodings with a safe error", () => {
    expect(() => extract("content", "text/plain; charset=made-up")).toThrow(
      new WebError(
        "INVALID_RESPONSE",
        "The response uses an unsupported text encoding.",
      ),
    );
  });
});
