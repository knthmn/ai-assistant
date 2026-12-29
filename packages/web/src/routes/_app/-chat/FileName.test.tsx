import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { FileName } from "./FileName";

describe("FileName", () => {
  it.each([
    ["inventory.xlsx", "inventory", ".xlsx"],
    ["budget.numbers", "budget", ".numbers"],
    [".env", ".env", ""],
    [
      "notes. a sentence without an ending",
      "notes. a sentence without an ending",
      "",
    ],
  ])("keeps the ending of %s when it is shortened", (name, start, ending) => {
    render(<FileName name={name} />, { wrapper: ComponentTestingProvider });

    const [first, last] =
      screen.getByTitle(name).querySelector("[aria-hidden]")?.children ?? [];
    expect(first?.textContent).toBe(start);
    expect(first).toHaveClass("truncate");
    expect(last?.textContent).toBe(ending);
    expect(last).not.toHaveClass("truncate");
  });
});
