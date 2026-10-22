export const PROMPT_LINE_ESCAPING =
  "Each entry is on one line, and &amp;, &lt; and &gt; stand for &, < and >.";

export function asPromptLine(content: string): string {
  // bearer:disable javascript_lang_manual_html_sanitization
  return content
    .replace(/\s+/gu, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
