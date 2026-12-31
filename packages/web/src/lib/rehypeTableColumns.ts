import type { Element, ElementContent, Root, RootContent } from "hast";

const SHORT_CELL_LENGTH = 26;
const EMPTY_VALUE = /^(?:|[-–—]|n\/a)$/iu;
const IP_ADDRESS = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?!$)|$)){4}$/u;
const NUMBER =
  /^[-+−]?(?:[€$£¥]\s?)?(?:\d{1,3}([.,\s])\d{3}(?:\1\d{3})*|\d+)(?:[.,]\d+)?\s?(?:%|[€$£¥]|[a-z]{1,3})?$/iu;

function isNumber(text: string): boolean {
  return NUMBER.test(text) && !IP_ADDRESS.test(text);
}

function elementsNamed(
  nodes: (RootContent | ElementContent)[],
  names: readonly string[],
): Element[] {
  return nodes.flatMap((node) => {
    if (node.type !== "element") return [];
    return names.includes(node.tagName)
      ? [node]
      : elementsNamed(node.children, names);
  });
}

function textOf(node: ElementContent): string {
  if (node.type === "text") return node.value;
  return node.type === "element" ? node.children.map(textOf).join("") : "";
}

function markColumns(table: Element) {
  const [header = [], ...body] = elementsNamed(table.children, ["tr"]).map(
    (row) =>
      elementsNamed(row.children, ["th", "td"]).map((cell) => ({
        cell,
        text: textOf(cell).trim(),
      })),
  );
  header.forEach((heading, column) => {
    const values = body.flatMap((row) => row[column] ?? []);
    const numeric =
      values.some(({ text }) => isNumber(text)) &&
      values.every(({ text }) => EMPTY_VALUE.test(text) || isNumber(text));
    for (const { cell, text } of [heading, ...values]) {
      if (numeric) cell.properties["dataNumeric"] = "";
      if (text.length < SHORT_CELL_LENGTH) cell.properties["dataShort"] = "";
    }
  });
}

export function rehypeTableColumns() {
  return (tree: Root) => {
    for (const table of elementsNamed(tree.children, ["table"])) {
      markColumns(table);
    }
  };
}
