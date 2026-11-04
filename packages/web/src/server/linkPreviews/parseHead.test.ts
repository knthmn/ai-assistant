import { describe, expect, it } from "vite-plus/test";

import { decodeHtml, parseHead } from "@/server/linkPreviews/parseHead";

const PAGE = "https://example.com/blog/post?id=1";

describe("parseHead", () => {
  it("reads the Open Graph tags", () => {
    const html = `<!doctype html><html><head>
      <title>Plain title</title>
      <meta property="og:title" content="Cooking &amp; rice">
      <meta property="og:description" content="  How to cook
        rice well.  ">
      <meta property="og:site_name" content="Example Blog">
      <meta property="og:image" content="https://cdn.example.com/rice.png">
    </head><body><meta property="og:title" content="Late"></body></html>`;
    expect(parseHead(html, PAGE)).toEqual({
      title: "Cooking & rice",
      description: "How to cook rice well.",
      siteName: "Example Blog",
      imageUrl: "https://cdn.example.com/rice.png",
    });
  });

  it("falls back to twitter:image, the description tag and <title>", () => {
    const html = `<head>
      <title> Plain &lt;title&gt; </title>
      <meta name="description" content="Short text">
      <meta name="twitter:image" content="/images/card.jpg">
    </head>`;
    expect(parseHead(html, PAGE)).toEqual({
      title: "Plain <title>",
      description: "Short text",
      siteName: "",
      imageUrl: "https://example.com/images/card.jpg",
    });
  });

  it("resolves a relative image URL against the final page URL", () => {
    expect(
      parseHead(
        '<meta property="og:image" content="../img/a.webp">',
        "https://example.com/blog/post",
      ).imageUrl,
    ).toBe("https://example.com/img/a.webp");
  });

  it("ignores empty tags, tags after the head and images that are not web URLs", () => {
    const html = `<head>
      <meta property="og:title" content="">
      <meta property="og:image" content="javascript:alert(1)">
      <meta name="twitter:image" content="data:image/png;base64,AAAA">
      <title>Fallback</title>
    </head><body><title>Body title</title>
      <meta property="og:image" content="https://example.com/late.png">
    </body>`;
    expect(parseHead(html, PAGE)).toEqual({
      title: "Fallback",
      description: "",
      siteName: "",
      imageUrl: undefined,
    });
  });

  it("shortens long text", () => {
    const html = `<meta property="og:title" content="${"a".repeat(400)}">`;
    const { title } = parseHead(html, PAGE);
    expect(title).toHaveLength(300);
    expect(title.endsWith("…")).toBe(true);
  });
});

describe("decodeHtml", () => {
  it("uses the charset of the header, then of the meta tag", () => {
    const latin1 = Buffer.from(
      '<meta charset="iso-8859-1"><title>Caf\xe9</title>',
      "latin1",
    );
    expect(decodeHtml(latin1, "text/html")).toContain("Café");
    expect(
      decodeHtml(
        Buffer.from("<title>Café</title>"),
        "text/html; charset=utf-8",
      ),
    ).toContain("Café");
    expect(
      decodeHtml(Buffer.from("<title>x</title>"), "text/html; charset=bogus"),
    ).toContain("x");
  });
});
