import { defineTool } from "@earendil-works/pi-durable";
import { Type } from "typebox";

import type { Permission } from "@/definitions/connection.defn";
import {
  authorize,
  providerClient,
} from "@/server/connections/providerRequest";
import type { Cradle } from "@/server/cradle";

import { outputCursor, parameters, run } from "./connectionResult";

const connection = Type.String({ pattern: "^notion/[1-9][0-9]*$" });
const reference = Type.String({
  minLength: 1,
  maxLength: 2048,
  description: "Notion link or ID.",
});
const content = Type.String({ maxLength: 400_000 });
const title = Type.Optional(Type.String({ maxLength: 2000 }));
const record = Type.Record(Type.String(), Type.Unknown());
const properties = Type.Optional(
  Type.Record(Type.String(), Type.Unknown(), {
    description:
      'Notion API property values by column name, such as {"Status":{"status":{"name":"Done"}}}.',
  }),
);
const pageToken = Type.Optional(Type.String({ minLength: 1, maxLength: 2048 }));
const limit = Type.Optional(Type.Integer({ minimum: 1, maximum: 100 }));

function readable(deps: Cradle, ref: string) {
  try {
    authorize(deps, ref, "notion", ["read"]);
    return true;
  } catch {
    return false;
  }
}
export function notionTools(deps: Cradle) {
  const client = (
    ref: string,
    permissions: Permission[],
    signal: AbortSignal | undefined,
  ) => providerClient(deps, ref, "notion", permissions, signal);
  return [
    defineTool({
      name: "notion_search",
      description:
        "Find Notion pages and databases by title. Omit query to list what the connection can see. Use next as pageToken.",
      parameters: parameters({
        connection,
        query: Type.Optional(Type.String({ maxLength: 1000 })),
        type: Type.Optional(
          Type.Union([Type.Literal("page"), Type.Literal("database")]),
        ),
        pageToken,
        limit,
        outputCursor,
      }),
      replay: "safe",
      execute: (args, _, ctx) =>
        run(
          args.connection,
          () => client(args.connection, ["read"], ctx.abortSignal).search(args),
          args.outputCursor ?? "",
        ),
    }),
    defineTool({
      name: "notion_read",
      description:
        "Read a page or block as Notion-flavored Markdown with its properties, or the columns of a database. Set comments to list open comments on a page or block instead. Links that end in ?signature-removed are stored files and cannot be downloaded.",
      parameters: parameters({
        connection,
        target: reference,
        comments: Type.Optional(Type.Boolean()),
        pageToken,
        outputCursor,
      }),
      replay: "safe",
      execute: (args, _, ctx) =>
        run(
          args.connection,
          () => client(args.connection, ["read"], ctx.abortSignal).read(args),
          args.outputCursor ?? "",
        ),
    }),
    defineTool({
      name: "notion_query",
      description:
        "List rows of a database. filter and sorts use the Notion API format for data sources. Rows show only their title unless you name columns. Use notion_read for the columns, and next as pageToken.",
      parameters: parameters({
        connection,
        database: reference,
        filter: Type.Optional(record),
        sorts: Type.Optional(Type.Array(record, { maxItems: 100 })),
        columns: Type.Optional(
          Type.Array(Type.String({ maxLength: 200 }), { maxItems: 50 }),
        ),
        pageToken,
        limit,
        outputCursor,
      }),
      replay: "safe",
      execute: (args, _, ctx) =>
        run(
          args.connection,
          () => client(args.connection, ["read"], ctx.abortSignal).query(args),
          args.outputCursor ?? "",
        ),
    }),
    defineTool({
      name: "notion_create",
      description:
        "Create a page under a page or in a database. Supply either page or database. content is Notion-flavored Markdown without the title. A page under a page has no properties besides its title.",
      parameters: parameters({
        connection,
        page: Type.Optional(reference),
        database: Type.Optional(reference),
        title,
        properties,
        content: Type.Optional(content),
      }),
      replay: "unsafe",
      execute: ({ connection: ref, ...input }, _, ctx) =>
        run(ref, () => client(ref, ["write"], ctx.abortSignal).create(input)),
    }),
    defineTool({
      name: "notion_edit",
      description:
        "Make one kind of change to a page: title and properties, replace (exact text from notion_read, also needs Read), insert at the start or end, or content (replaces everything). Prefer replace, because content can lose files and comments. Cannot remove subpages or databases. Check warnings for replacements that did not match.",
      parameters: parameters({
        connection,
        page: reference,
        title,
        properties,
        replace: Type.Optional(
          Type.Array(
            Type.Object({
              old: Type.String({ minLength: 1, maxLength: 100_000 }),
              new: content,
              all: Type.Optional(
                Type.Boolean({
                  description: "Replace every match instead of the only one.",
                }),
              ),
            }),
            { minItems: 1, maxItems: 100 },
          ),
        ),
        insert: Type.Optional(
          Type.Object({
            content,
            position: Type.Union([Type.Literal("start"), Type.Literal("end")]),
          }),
        ),
        content: Type.Optional(content),
      }),
      replay: "unsafe",
      execute: ({ connection: ref, ...input }, _, ctx) =>
        run(ref, async () => {
          const result = await client(
            ref,
            input.replace ? ["write", "read"] : ["write"],
            ctx.abortSignal,
          ).edit(input);
          return readable(deps, ref)
            ? result
            : {
                id: result["id"],
                url: result["url"],
                warnings: result["warnings"] ? "Check the page." : undefined,
              };
        }),
    }),
    defineTool({
      name: "notion_comment",
      description:
        "Comment on a page or block, or reply in a discussion from notion_read. Supply exactly one of page, block and discussion. text is Markdown. Notion can notify people.",
      parameters: parameters({
        connection,
        page: Type.Optional(reference),
        block: Type.Optional(reference),
        discussion: Type.Optional(
          Type.String({
            minLength: 1,
            maxLength: 100,
            description: "Discussion ID from notion_read.",
          }),
        ),
        text: Type.String({ minLength: 1, maxLength: 100_000 }),
      }),
      replay: "unsafe",
      execute: ({ connection: ref, ...input }, _, ctx) =>
        run(ref, () => client(ref, ["write"], ctx.abortSignal).comment(input)),
    }),
  ];
}
