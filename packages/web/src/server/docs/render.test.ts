import { describe, expect, it } from "vite-plus/test";

import { DocError, placeholderKeys, renderDoc } from "@/server/docs/render";

const page = (
  body: string,
  frontmatter = "title: Timers\ndescription: Set timers.",
) => `---\n${frontmatter}\n---\n\n${body}`;

describe("renderDoc", () => {
  it("replaces placeholders and reads the frontmatter", () => {
    expect(
      renderDoc(
        "timers.md",
        page(
          "At most {{timers.max}} timers, every {{ timers.minInterval }}.",
          "title: Timers\ndescription: Set timers.\norder: 3",
        ),
        { "timers.max": "100", "timers.minInterval": "5 minutes" },
      ),
    ).toEqual({
      title: "Timers",
      description: "Set timers.",
      order: 3,
      text: page(
        "At most 100 timers, every 5 minutes.",
        "title: Timers\ndescription: Set timers.\norder: 3",
      ),
    });
  });

  it("rejects an unknown placeholder", () => {
    expect(() => renderDoc("a.md", page("{{nope}}"), {})).toThrow(
      new DocError("a.md", "unknown placeholder {{nope}}"),
    );
    expect(() => renderDoc("a.md", page("{{toString}}"), {})).toThrow(
      "a.md: unknown placeholder {{toString}}",
    );
  });

  it("keeps closing braces of code", () => {
    expect(
      renderDoc("a.md", page("`return { wake: { ok: true }}`"), {}).text,
    ).toContain("`return { wake: { ok: true }}`");
  });

  it("rejects a placeholder that is not well formed", () => {
    for (const body of ["{{body-max}}", "{{ 1x }}", "{{bodyMax}"]) {
      expect(() => renderDoc("a.md", page(body), { bodyMax: "1" })).toThrow(
        "a.md: a placeholder is not well formed",
      );
    }
  });

  it("reads frontmatter after a byte order mark", () => {
    expect(renderDoc("a.md", `\uFEFF${page("x")}`, {}).title).toBe("Timers");
  });

  it("rejects pages without a title or description", () => {
    expect(() => renderDoc("a.md", "# No frontmatter", {})).toThrow(
      "a.md: no frontmatter",
    );
    expect(() =>
      renderDoc("a.md", page("x", "description: Set timers."), {}),
    ).toThrow("a.md: the frontmatter has no title");
    expect(() => renderDoc("a.md", page("x", "title: Timers"), {})).toThrow(
      "a.md: the frontmatter has no description",
    );
    expect(() =>
      renderDoc(
        "a.md",
        page("x", "title: T\ndescription: D\norder: first"),
        {},
      ),
    ).toThrow("a.md: order is not a number");
    expect(() => renderDoc("a.md", page("x", "title: [unclosed"), {})).toThrow(
      "a.md: the frontmatter is not a valid YAML mapping",
    );
  });

  it("lists the placeholder keys", () => {
    expect(placeholderKeys("{{a.b}} and {{ c }} but not { d }")).toEqual([
      "a.b",
      "c",
    ]);
  });
});
