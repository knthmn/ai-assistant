import { Type } from "@earendil-works/pi-ai";
import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import type { Result } from "neverthrow";

import { DOCS_VM_DIR } from "@/server/sandbox/vmPaths";
import type { WebFailure, WebService } from "@/server/services/WebService";

export function createWebExtension(deps: Pick<WebService, "search" | "fetch">) {
  return defineExtension({
    name: "web",
    tools: [
      defineTool({
        name: "web_search",
        description:
          "Search the web using the default provider selected in Settings. Returns titled source URLs and snippets.",
        parameters: Type.Object({
          query: Type.String({
            minLength: 1,
            maxLength: 600,
            description: "Search query, at most 75 words.",
          }),
          max_results: Type.Optional(
            Type.Integer({ minimum: 1, maximum: 10, default: 5 }),
          ),
        }),
        replay: "safe",
        execute: async (args, _api, context) =>
          toolResult(
            await deps.search(args, context.abortSignal),
            (value) =>
              `Search provider: ${value.provider}\n\n${value.results.length === 0 ? "No results found. Try a different query." : value.results.map((entry, index) => `${String(index + 1)}. ${entry.title}\n${entry.url}\n${entry.date === undefined ? "" : `${entry.date}\n`}${entry.snippet}`).join("\n\n")}`,
          ),
      }),
      defineTool({
        name: "web_fetch",
        description: `Read a public HTTP(S) page. Returns main HTML content as Markdown and plain text or JSON without reformatting. Long content is truncated with a note. It does not run JavaScript or read PDFs, and it cannot reach private networks or the app. See ${DOCS_VM_DIR}/features/web.md.`,
        parameters: Type.Object({
          url: Type.String({ minLength: 1, maxLength: 8192 }),
        }),
        replay: "safe",
        execute: async (args, _api, context) =>
          toolResult(
            await deps.fetch(args.url, context.abortSignal),
            (value) =>
              `URL: ${value.url}\n${value.title === undefined ? "" : `Title: ${value.title}\n`}Content-Type: ${value.contentType}\n\n${value.content}`,
          ),
      }),
    ],
  });
}

function toolResult<T>(
  result: Result<T, WebFailure>,
  format: (value: T) => string,
) {
  if (result.isErr()) {
    return {
      isError: true,
      output: [
        {
          type: "text" as const,
          text: `${result.error.type}: ${result.error.data.message}`,
        },
      ],
    };
  }
  return { output: [{ type: "text" as const, text: format(result.value) }] };
}
