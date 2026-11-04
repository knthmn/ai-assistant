import type { HighlighterCore, LanguageRegistration } from "shiki/core";

import type { CodeLanguage } from "./previewKind";

export interface CodeToken {
  content: string;
  light: string | undefined;
  dark: string | undefined;
}

type LanguageModule = { default: LanguageRegistration[] };

const LANGUAGE_LOADERS: Record<CodeLanguage, () => Promise<LanguageModule>> = {
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  shellscript: () => import("shiki/langs/shellscript.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
};

const THEMES = {
  light: "github-light-high-contrast",
  dark: "github-dark-high-contrast",
} as const;

let highlighter: Promise<HighlighterCore> | undefined;

function loadHighlighter(): Promise<HighlighterCore> {
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] =
      await Promise.all([
        import("shiki/core"),
        import("shiki/engine/javascript"),
      ]);
    return createHighlighterCore({
      themes: [
        import("shiki/themes/github-light-high-contrast.mjs"),
        import("shiki/themes/github-dark-high-contrast.mjs"),
      ],
      langs: [],
      engine: createJavaScriptRegexEngine(),
    });
  })();
  highlighter.catch(() => {
    highlighter = undefined;
  });
  return highlighter;
}

export async function highlight(
  code: string,
  language: CodeLanguage,
): Promise<CodeToken[][]> {
  const core = await loadHighlighter();
  if (!core.getLoadedLanguages().includes(language)) {
    await core.loadLanguage((await LANGUAGE_LOADERS[language]()).default);
  }
  return core
    .codeToTokensWithThemes(code, { lang: language, themes: THEMES })
    .map((line) =>
      line.map((token) => ({
        content: token.content,
        light: token.variants["light"]?.color,
        dark: token.variants["dark"]?.color,
      })),
    );
}
