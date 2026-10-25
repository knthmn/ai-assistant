const pages = import.meta.glob<string>("../../../../../docs/en/**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

const others = import.meta.glob(
  ["../../../../../docs/en/**/*", "!../../../../../docs/en/**/*.md"],
  { query: "?raw", import: "default" },
);

function relative(path: string): string {
  return path.slice(path.indexOf("/docs/en/") + "/docs/en/".length);
}

export const BUNDLED_DOCS: Readonly<Record<string, string>> =
  Object.fromEntries(
    Object.entries(pages).map(([path, text]) => [relative(path), text]),
  );

export const UNSUPPORTED_DOC_FILES: readonly string[] =
  Object.keys(others).map(relative);
