import type { Element, Root } from "hast";
import { describe, expect, it } from "vite-plus/test";

import { rehypeTableColumns } from "./rehypeTableColumns";

function element(tagName: string, children: Element["children"]): Element {
  return { type: "element", tagName, properties: {}, children };
}

function markedColumns(rows: string[][], property: string): boolean[][] {
  const table = element(
    "table",
    rows.map((row, index) =>
      element(
        "tr",
        row.map((value) =>
          element(index === 0 ? "th" : "td", [
            element("strong", [{ type: "text", value }]),
          ]),
        ),
      ),
    ),
  );
  const tree: Root = { type: "root", children: [table] };
  rehypeTableColumns()(tree);
  return table.children.map((row) =>
    row.type === "element"
      ? row.children.map(
          (cell) => cell.type === "element" && property in cell.properties,
        )
      : [],
  );
}

describe("rehypeTableColumns", () => {
  it.each([
    ["decimals", ["0.271", "1,015"]],
    ["amounts", ["€ 12", "-3.50 €", "$4"]],
    [
      "grouped numbers",
      ["1,234,567.89", "1.234,50", "1.234.567.890", "12 345"],
    ],
    ["units", ["12 kWh", "80%"]],
    ["missing values", ["12", "", "-", "n/a"]],
  ])("marks a column of %s with its heading", (_name, values) => {
    expect(
      markedColumns(
        [["Value"], ...values.map((value) => [value])],
        "dataNumeric",
      ),
    ).toEqual([[true], ...values.map(() => [true])]);
  });

  it.each([
    ["text", ["4 weeks", "12"]],
    ["dates", ["2026-12-19"]],
    ["dotted dates", ["19.12.2026"]],
    ["versions", ["1.2.3"]],
    ["IP addresses", ["192.168.0.1", "192.168.100.100"]],
    ["only missing values", ["-", ""]],
  ])("does not mark a column of %s", (_name, values) => {
    expect(
      markedColumns(
        [["Value"], ...values.map((value) => [value])],
        "dataNumeric",
      ),
    ).toEqual([[false], ...values.map(() => [false])]);
  });

  it("marks short cells one by one", () => {
    expect(
      markedColumns(
        [
          ["Offer", "Leaving early"],
          ["Flex", "Free after the first year of the contract"],
        ],
        "dataShort",
      ),
    ).toEqual([
      [true, true],
      [true, false],
    ]);
  });
});
