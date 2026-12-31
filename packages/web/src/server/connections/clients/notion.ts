import * as z from "zod";

import {
  ClientError,
  type CreateClient,
  type NotionClient,
  type NotionEdit,
  type ProviderRequest,
} from "./contracts";
import {
  column,
  plainText,
  propertyValues,
  titleOf,
  withoutSignatures,
} from "./notionValues";

export const notionHeaders = { "Notion-Version": "2026-12-01" };
const root = "https://api.notion.com/v1/";
const markdownVersion = "v2";
const leadingHeading = /^(?:[ \t]*[\r\n])* {0,3}#(?:[ \t\r\n]|$)/u;

const Properties = z.record(z.string(), z.unknown());
const Item = z.object({
  object: z.string(),
  id: z.string(),
  url: z.string().nullish(),
  title: z.unknown().optional(),
  properties: Properties.optional(),
  parent: z.unknown().optional(),
  last_edited_time: z.string().optional(),
  in_trash: z.boolean().optional(),
});
const List = z.object({
  results: z.array(Item),
  next_cursor: z.string().nullish(),
  request_status: z.object({ type: z.string() }).nullish(),
});
const Database = Item.extend({
  data_sources: z.array(
    z.object({ id: z.string(), name: z.string().nullish() }),
  ),
});
const Markdown = z.object({
  markdown: z.string(),
  truncated: z.boolean(),
  unknown_block_ids: z.array(z.string()),
});
const Edited = z.object({
  id: z.string(),
  warnings: z
    .array(z.object({ code: z.string(), message: z.string().optional() }))
    .optional(),
});
const Reference = z.object({ id: z.string(), url: z.string().nullish() });
const Comment = z.object({
  id: z.string(),
  discussion_id: z.string(),
  created_time: z.string().optional(),
  rich_text: z.unknown().optional(),
  display_name: z.object({ resolved_name: z.string().nullish() }).nullish(),
  attachments: z.array(z.object({ category: z.string() })).nullish(),
});
const CreatedComment = z.object({
  id: z.string(),
  discussion_id: z.string().optional(),
});
const Comments = z.object({
  results: z.array(Comment),
  next_cursor: z.string().nullish(),
});

const uuid =
  /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/iu;
function normalize(value: string | undefined | null) {
  if (!value || !uuid.test(value)) return undefined;
  return value
    .replaceAll("-", "")
    .toLowerCase()
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/u, "$1-$2-$3-$4-$5");
}
const notionHost = /(?:^|\.)notion\.(?:so|com|site)$/u;
export function notionTarget(value: string): { id: string; block?: string } {
  const text = value.trim();
  const direct = normalize(text.replace(/^collection:\/\//u, ""));
  if (direct) return { id: direct };
  const url = URL.canParse(text) ? new URL(text) : undefined;
  if (url && notionHost.test(url.hostname)) {
    const last = url.pathname.split("/").findLast((part) => part !== "") ?? "";
    const id =
      normalize(url.searchParams.get("p")) ??
      normalize(last) ??
      normalize(last.slice(-32));
    const block = normalize(url.hash.slice(1).replace(/^block-/u, ""));
    if (id) return { id, ...(block ? { block } : {}) };
  }
  throw new ClientError("Supply a Notion link or ID.");
}
function link(id: string) {
  return `https://app.notion.com/p/${id.replaceAll("-", "")}`;
}
function hasStatus(error: unknown, ...statuses: number[]) {
  return (
    error instanceof ClientError &&
    error.status !== undefined &&
    statuses.includes(error.status)
  );
}
async function optional<T>(lookup: Promise<T>) {
  try {
    return await lookup;
  } catch (error) {
    if (hasStatus(error, 400, 404)) return undefined;
    throw error;
  }
}
function one(count: number, message: string) {
  if (count !== 1) throw new ClientError(message);
}
const given = (values: unknown[]) =>
  values.filter((value) => value !== undefined).length;
const titleValue = (title: string) => ({
  title: { title: [{ text: { content: title } }] },
});
function summary(item: z.infer<typeof Item>) {
  return {
    type: item.object === "data_source" ? "database" : item.object,
    id: item.id,
    title:
      item.object === "page" ? titleOf(item.properties) : plainText(item.title),
    url: item.url ?? undefined,
    parent: item.parent,
    edited: item.last_edited_time,
    inTrash: item.in_trash === true ? true : undefined,
  };
}

function editBody(edit: NotionEdit) {
  if (edit.replace !== undefined)
    return {
      type: "update_content",
      update_content: {
        content_updates: edit.replace.map((item) => ({
          old_str: item.old,
          new_str: item.new,
          replace_all_matches: item.all ?? false,
        })),
        allow_deleting_content: false,
      },
    };
  if (edit.insert !== undefined)
    return {
      type: "insert_content",
      insert_content: {
        content: edit.insert.content,
        position: { type: edit.insert.position },
      },
    };
  return {
    type: "replace_content",
    replace_content: {
      new_str: edit.content ?? "",
      allow_deleting_content: false,
    },
  };
}

export const createNotionClient: CreateClient<NotionClient> = (
  request: ProviderRequest,
) => {
  async function call<T>(
    path: string,
    schema: z.ZodType<T>,
    options: {
      method?: "GET" | "POST" | "PATCH";
      body?: unknown;
      query?: [string, string | number | undefined][];
    } = {},
  ) {
    const url = new URL(root + path);
    for (const [key, value] of options.query ?? [])
      if (value !== undefined) url.searchParams.append(key, String(value));
    const response = await request({
      url: url.href,
      method: options.method ?? "GET",
      headers: { ...notionHeaders, "Content-Type": "application/json" },
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
    });
    return schema.parse(await response.json());
  }

  async function markdown(id: string) {
    const page = await call(`pages/${id}/markdown`, Markdown, {
      query: [["markdown_version", markdownVersion]],
    });
    const incomplete = page.truncated || page.unknown_block_ids.length > 0;
    const content = withoutSignatures(page.markdown);
    if (incomplete)
      return {
        incomplete:
          "Part of the content is missing: hidden from this connection, or too long. Read each missing block by ID. Not found means hidden.",
        missingBlocks: page.unknown_block_ids,
        ...(page.unknown_block_ids.length >= 100
          ? { note: "More blocks can be missing than the IDs listed." }
          : {}),
        content,
      };
    return content.trim() === ""
      ? { note: "This page is empty." }
      : { content };
  }
  async function database(id: string) {
    const found = await call(`databases/${id}`, Database);
    const sources = found.data_sources;
    if (sources.length === 0)
      throw new ClientError(
        "Notion shows no data source for this database. It can be a linked view, or its original database is not shared. The user can share the original database.",
      );
    return { ...summary(found), sources };
  }
  async function source(id: string) {
    const found = await call(`data_sources/${id}`, Item);
    return {
      ...summary(found),
      columns: Object.entries(found.properties ?? {}).map(([name, value]) =>
        column(name, value),
      ),
    };
  }
  function onlySource(
    found: Awaited<ReturnType<typeof database>>,
    names: boolean,
  ) {
    const [first, ...others] = found.sources;
    if (first && others.length === 0) return first.id;
    throw new ClientError(
      `This database has several data sources. Supply the ID of one: ${found.sources.map((s) => s.id).join(", ")}.`,
      names ? JSON.stringify(found.sources) : undefined,
    );
  }

  return {
    async search({ query, type, pageToken, limit }) {
      const page = await call("search", List, {
        method: "POST",
        body: {
          query,
          start_cursor: pageToken,
          page_size: limit ?? 20,
          ...(type
            ? {
                filter: {
                  property: "object",
                  value: type === "database" ? "data_source" : "page",
                },
              }
            : {}),
        },
      });
      return {
        results: page.results.map(summary),
        next: page.next_cursor ?? undefined,
        ...(page.results.length === 0 && !page.next_cursor
          ? {
              note: "No titles match. Search covers only titles of pages and databases shared with this connection. New pages can take time to appear.",
            }
          : {}),
      };
    },
    async read({ target, comments, pageToken }) {
      const { id, block } = notionTarget(target);
      if (comments) {
        const page = await call("comments", Comments, {
          query: [
            ["block_id", block ?? id],
            ["page_size", 100],
            ["start_cursor", pageToken],
          ],
        });
        return {
          comments: page.results.map((comment) => ({
            id: comment.id,
            discussion: comment.discussion_id,
            author: comment.display_name?.resolved_name ?? undefined,
            time: comment.created_time,
            text: plainText(comment.rich_text),
            attachments: comment.attachments?.map((file) => file.category),
          })),
          next: page.next_cursor ?? undefined,
          note:
            page.results.length === 0 && !page.next_cursor
              ? "No open comments here. Comments on blocks inside a page are listed only for that block."
              : "Comments on blocks inside a page are listed only for that block.",
        };
      }
      if (block)
        return { type: "block", id: block, ...(await markdown(block)) };
      const page = await optional(call(`pages/${id}`, Item));
      if (page)
        return {
          ...summary(page),
          properties: propertyValues(page.properties ?? {}),
          ...(await markdown(id)),
        };
      const found = await optional(database(id));
      if (found) {
        const [first, ...others] = found.sources;
        if (!first || others.length > 0) return found;
        const { columns } = await source(first.id);
        return { ...found, columns };
      }
      return (
        (await optional(source(id))) ?? {
          type: "block",
          id,
          ...(await markdown(id)),
        }
      );
    },
    async query({
      database: target,
      filter,
      sorts,
      columns,
      pageToken,
      limit,
    }) {
      const { id: targetId } = notionTarget(target);
      const found = await optional(database(targetId));
      const id = found ? onlySource(found, true) : targetId;
      let names: string[] = [];
      if (columns?.length) {
        const title = (await source(id)).columns.find(
          (item) => "type" in item && item.type === "title",
        );
        names = [...new Set([...(title ? [title.name] : []), ...columns])];
      }
      const page = await call(`data_sources/${id}/query`, List, {
        method: "POST",
        query: names.map((name) => ["filter_properties", name]),
        body: {
          filter,
          sorts,
          start_cursor: pageToken,
          page_size: limit ?? 50,
        },
      });
      const incomplete = page.request_status?.type === "incomplete";
      return {
        rows: page.results.map((row) => ({
          type: row.object === "data_source" ? "database" : undefined,
          id: row.id,
          url: row.url ?? undefined,
          ...(row.object === "data_source"
            ? { title: plainText(row.title) }
            : { properties: propertyValues(row.properties ?? {}) }),
        })),
        next: page.next_cursor ?? undefined,
        ...(incomplete
          ? {
              incomplete:
                "Notion stops at 10,000 rows. Narrow the filter to see the rest.",
            }
          : page.results.length === 0 && !page.next_cursor
            ? { note: "No rows match." }
            : {}),
      };
    },
    async create({ page, database: target, title, properties, content }) {
      one(given([page, target]), "Supply either page or database.");
      const { id } = notionTarget(page ?? target ?? "");
      let refused = false;
      let found;
      if (target !== undefined)
        try {
          found = await optional(database(id));
        } catch (error) {
          if (!hasStatus(error, 403)) throw error;
          refused = true;
        }
      const parent =
        target === undefined
          ? { type: "page_id", page_id: id }
          : {
              type: "data_source_id",
              data_source_id: found ? onlySource(found, false) : id,
            };
      const created = await call("pages", Reference, {
        method: "POST",
        body: {
          parent,
          properties: {
            ...properties,
            ...(title === undefined ? {} : titleValue(title)),
          },
          ...(content === undefined
            ? {}
            : { markdown: content, markdown_version: markdownVersion }),
        },
      }).catch((error: unknown) => {
        throw refused && hasStatus(error, 404)
          ? new ClientError(
              'Not found. Either the database is not shared with this connection, or this is a database ID, which needs "Read content" in Notion. The user can check both.',
            )
          : error;
      });
      const result = { id: created.id, url: created.url ?? link(created.id) };
      if (!content || !leadingHeading.test(content)) return result;
      return {
        ...result,
        warnings: [
          {
            code: "heading_removed",
            message:
              "Notion dropped the first heading from the page body and used it as the title if none was supplied. To keep it in the body too, use notion_edit to insert it at the start.",
          },
        ],
      };
    },
    async edit({ page, ...edit }) {
      const { id } = notionTarget(page);
      const attributes = given([edit.title, edit.properties]) > 0;
      one(
        given([edit.replace, edit.insert, edit.content]) + (attributes ? 1 : 0),
        "Supply one kind of change: title and properties, replace, insert or content.",
      );
      if (attributes) {
        const updated = await call(`pages/${id}`, Reference, {
          method: "PATCH",
          body: {
            properties: {
              ...edit.properties,
              ...(edit.title === undefined ? {} : titleValue(edit.title)),
            },
          },
        });
        return { id: updated.id, url: link(updated.id) };
      }
      const edited = await call(`pages/${id}/markdown`, Edited, {
        method: "PATCH",
        body: { ...editBody(edit), markdown_version: markdownVersion },
      });
      return {
        id: edited.id,
        url: link(edited.id),
        warnings: edited.warnings,
      };
    },
    async comment({ page, block, discussion, text }) {
      one(
        given([page, block, discussion]),
        "Supply one of page, block or discussion.",
      );
      const thread = normalize(discussion);
      if (discussion !== undefined && thread === undefined)
        throw new ClientError("Supply the discussion ID from notion_read.");
      const target = notionTarget(page ?? block ?? thread ?? "");
      const created = await call("comments", CreatedComment, {
        method: "POST",
        body: {
          ...(page !== undefined
            ? { parent: { page_id: target.id } }
            : block !== undefined
              ? { parent: { block_id: target.block ?? target.id } }
              : { discussion_id: target.id }),
          markdown: text,
          markdown_version: markdownVersion,
        },
      });
      return { id: created.id, discussion: created.discussion_id };
    },
  };
};
