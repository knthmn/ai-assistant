import * as z from "zod";

import type { NotionWatchEvent } from "@/definitions/watch.defn";
import {
  ClientError,
  type ProviderRequest,
} from "@/server/connections/clients/contracts";
import {
  notionHeaders,
  notionTarget,
} from "@/server/connections/clients/notion";
import {
  plainText,
  propertyValue,
  titleOf,
  withoutSignatures,
} from "@/server/connections/clients/notionValues";

const MAX_BLOCK_READS = 8;
const MAX_COMMENT_ANCESTORS = 100;
export class NotionDepthError extends Error {}
const MAX_BLOCK_PREVIEWS = 5;
const MAX_PROPERTY_PREVIEWS = 8;

const Id = z
  .union([z.guid(), z.string().regex(/^[a-f\d]{32}$/iu)])
  .transform((value) => notionTarget(value).id);
const PropertyId = z.union([Id, z.string().regex(/^[\w%~.!*'()-]{1,64}$/u)]);
const Author = z.object({ id: Id, type: z.enum(["person", "bot"]) });
const PageEntity = z.object({ id: Id, type: z.literal("page") });
const UpdatedBlock = z.object({
  id: Id,
  type: z.enum(["block", "page", "database"]),
});
const Base = z.object({
  id: Id,
  timestamp: z.iso.datetime({ offset: true }),
  authors: z
    .array(Author)
    .max(100)
    .refine((authors) => authors.some((author) => author.type === "person")),
});
const Payload = z.discriminatedUnion("type", [
  Base.extend({
    type: z.literal("comment.created"),
    entity: z.object({ id: Id, type: z.literal("comment") }),
    data: z.object({
      page_id: Id,
      discussion_id: Id,
      property_id: PropertyId.optional(),
      parent: z.object({ id: Id, type: z.enum(["page", "block"]) }),
    }),
  }),
  Base.extend({
    type: z.literal("page.content_updated"),
    entity: PageEntity,
    data: z.object({ updated_blocks: z.array(UpdatedBlock).max(100) }),
  }),
  Base.extend({
    type: z.literal("page.properties_updated"),
    entity: PageEntity,
    data: z.object({ updated_properties: z.array(PropertyId).max(100) }),
  }),
]);

type CommentEvent = {
  event: "notion.comment";
  type: "comment.created";
  commentId: string;
  discussionId: string;
  parent: { id: string; type: "page" | "block" };
  propertyId?: string;
};
export type NotionEvent = {
  id: string;
  time: number;
  pageId: string;
  authors: z.output<typeof Author>[];
} & (
  | CommentEvent
  | {
      event: "notion.edit";
      type: "page.content_updated";
      blocks: z.output<typeof UpdatedBlock>[];
    }
  | {
      event: "notion.edit";
      type: "page.properties_updated";
      properties: string[];
    }
);

export function parseNotionEvent(payload: unknown): NotionEvent | undefined {
  const event = Payload.safeParse(payload).data;
  if (!event) return undefined;
  const { id, timestamp, authors, entity, type } = event;
  const base = { id, time: Date.parse(timestamp), authors };
  if (type === "comment.created") {
    const { page_id, parent, discussion_id, property_id } = event.data;
    if (
      (parent.type === "page" && parent.id !== page_id) ||
      (parent.type === "block" && (parent.id === page_id || property_id))
    )
      return undefined;
    return {
      ...base,
      type,
      event: "notion.comment",
      pageId: page_id,
      parent,
      commentId: entity.id,
      discussionId: discussion_id,
      ...(property_id ? { propertyId: property_id } : {}),
    };
  }
  const edit = { ...base, pageId: entity.id, event: "notion.edit" as const };
  return type === "page.content_updated"
    ? { ...edit, type, blocks: event.data.updated_blocks }
    : { ...edit, type, properties: event.data.updated_properties };
}

export class NotionAccessError extends ClientError {
  constructor(readonly problem: "page" | "comments") {
    super(
      problem === "page"
        ? 'Check the page ID, share the page with this connection and enable "Read content" in Notion.'
        : 'Enable "Read comments" for this connection in Notion.',
    );
  }
}

function pageId(value: string) {
  const text = value.trim();
  const direct = Id.safeParse(text).data;
  if (direct) return direct;
  const url = URL.canParse(text) ? new URL(text) : undefined;
  if (
    url &&
    /^https:\/\//iu.test(text) &&
    !/[\s\\#]/u.test(text) &&
    !url.username &&
    !url.password &&
    !url.port
  ) {
    const row = url.searchParams.getAll("p");
    const last = url.pathname.split("/").findLast(Boolean) ?? "";
    if (
      row.length === 1
        ? Id.safeParse(row[0]).success
        : row.length === 0 &&
          (Id.safeParse(last).success || /-[a-f\d]{32}$/iu.test(last))
    )
      return notionTarget(text).id;
  }
  throw new ClientError("Supply a Notion page link or page ID.");
}

async function get(request: ProviderRequest, path: string): Promise<unknown> {
  const response = await request({
    method: "GET",
    url: `https://api.notion.com/v1/${path}`,
    headers: notionHeaders,
  });
  if (!response.ok)
    throw new ClientError("Notion request failed.", undefined, response.status);
  const body: unknown = await response.json();
  return body;
}
function denied(error: unknown): error is ClientError & { status: 403 | 404 } {
  return (
    error instanceof ClientError &&
    (error.status === 403 || error.status === 404)
  );
}
function shorten(text: string, limit: number) {
  const line = withoutSignatures(text)
    .replace(/https?:\/\/\S+/giu, "[link omitted]")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  return line.length > limit
    ? `${line.slice(0, limit).toWellFormed()}… (partial)`
    : line;
}

const Page = z.object({
  object: z.literal("page"),
  id: Id,
  in_trash: z.boolean().optional(),
  properties: z.record(z.string(), z.unknown()),
});
async function readPage(request: ProviderRequest, id: string) {
  const page = Page.parse(
    await get(request, `pages/${id}`).catch((error: unknown) => {
      if (denied(error)) throw new NotionAccessError("page");
      throw error;
    }),
  );
  if (page.id !== id) throw new ClientError("Notion returned another page.");
  if (page.in_trash) throw new NotionAccessError("page");
  const name = shorten(titleOf(page.properties), 200) || "Untitled";
  return { name, properties: page.properties };
}
async function checkComments(request: ProviderRequest, id: string) {
  const list = await get(request, `comments?block_id=${id}&page_size=1`).catch(
    (error: unknown) => {
      if (error instanceof ClientError && error.status === 403)
        throw new NotionAccessError("comments");
      throw error;
    },
  );
  z.object({ results: z.array(z.unknown()) }).parse(list);
}
export async function checkNotionPage(
  request: ProviderRequest,
  page: string,
  event: NotionWatchEvent,
): Promise<{ id: string; name: string }> {
  const id = pageId(page);
  const { name } = await readPage(request, id);
  if (event === "notion.comment") await checkComments(request, id);
  return { id, name };
}

const Parent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("page_id"), page_id: Id }),
  z.object({ type: z.literal("block_id"), block_id: Id }),
]);
const Block = z.looseObject({
  object: z.literal("block"),
  id: Id,
  parent: Parent,
  type: z.string(),
  in_trash: z.boolean().optional(),
  archived: z.boolean().optional(),
});
type ReadBlock = (id: string) => Promise<z.output<typeof Block> | undefined>;
function pageBlocks(
  request: ProviderRequest,
  page: string,
  comment: boolean,
): ReadBlock {
  const cache = new Map<string, z.output<typeof Block> | undefined>();
  return async (id) => {
    let current = id;
    const seen = new Set<string>();
    while (!seen.has(current)) {
      seen.add(current);
      if (!cache.has(current)) {
        if (comment && cache.size >= MAX_COMMENT_ANCESTORS)
          throw new NotionDepthError();
        if (!comment && cache.size >= MAX_BLOCK_READS) return undefined;
        const raw = await get(request, `blocks/${current}`).catch(
          (error: unknown) => {
            if (denied(error)) return undefined;
            throw error;
          },
        );
        cache.set(current, Block.safeParse(raw).data);
      }
      const block = cache.get(current);
      if (
        !block ||
        block.id !== current ||
        block.in_trash ||
        block.archived ||
        block.type === "child_page" ||
        block.type === "child_database"
      )
        return undefined;
      if (block.parent.type === "page_id")
        return block.parent.page_id === page ? cache.get(id) : undefined;
      current = block.parent.block_id;
    }
    return undefined;
  };
}

const RichText = z.array(z.object({ plain_text: z.string() }));
const Comment = z.object({
  object: z.literal("comment"),
  id: Id,
  discussion_id: Id,
  parent: Parent,
  property_id: PropertyId.optional(),
  rich_text: RichText,
  attachments: z.array(z.unknown()).optional(),
  has_pending_attachments: z.boolean().optional(),
  original_content_deleted: z.boolean().optional(),
});
async function commentPreview(
  request: ProviderRequest,
  event: NotionEvent & CommentEvent,
  readBlock: ReadBlock,
) {
  const raw = await get(request, `comments/${event.commentId}`).catch(
    async (error: unknown) => {
      if (!denied(error)) throw error;
      if (error.status === 403) await checkComments(request, event.pageId);
      return undefined;
    },
  );
  const comment = Comment.safeParse(raw).data;
  if (
    !comment ||
    comment.original_content_deleted ||
    comment.id !== event.commentId ||
    comment.discussion_id !== event.discussionId ||
    comment.property_id !== event.propertyId
  )
    return undefined;
  const parent = comment.parent;
  if (parent.type === "page_id") {
    if (
      event.parent.type !== "page" ||
      parent.page_id !== event.parent.id ||
      parent.page_id !== event.pageId
    )
      return undefined;
  } else if (
    event.parent.type !== "block" ||
    parent.block_id !== event.parent.id ||
    !(await readBlock(parent.block_id))
  )
    return undefined;
  const location = event.propertyId
    ? `property ${event.propertyId}`
    : `${event.parent.type} ${event.parent.id}`;
  return [
    `comment ID: ${event.commentId}`,
    `discussion ID: ${event.discussionId}`,
    `location: ${location}`,
    `preview: ${shorten(plainText(comment.rich_text), 1000) || "(no text)"}`,
    ...(comment.attachments?.length || comment.has_pending_attachments
      ? ["Partial preview: files omitted."]
      : []),
  ];
}

const BlockContent = z.object({
  rich_text: RichText,
  checked: z.boolean().optional(),
});
function blockText(block: z.output<typeof Block>) {
  const value = block[block.type];
  if (block.type === "table_row") {
    const row = z.object({ cells: z.array(RichText) }).safeParse(value).data;
    return row?.cells.map(plainText).join(" | ");
  }
  if (block.type === "equation") {
    const equation = z.object({ expression: z.string() }).safeParse(value);
    return equation.data?.expression;
  }
  const content = BlockContent.safeParse(value).data;
  if (!content) return undefined;
  const box =
    content.checked === undefined ? "" : content.checked ? "[x] " : "[ ] ";
  return box + plainText(content.rich_text);
}
async function blockPreview(
  blocks: z.output<typeof UpdatedBlock>[],
  readBlock: ReadBlock,
) {
  const lines = ["Changed blocks (latest content, not a diff):"];
  const shown = blocks.slice(0, MAX_BLOCK_PREVIEWS);
  for (const { id, type } of shown) {
    const block = type === "block" ? await readBlock(id) : undefined;
    const text = block && blockText(block);
    lines.push(
      `${id}: ${text === undefined ? "unavailable (partial)" : shorten(text, 300)}`,
    );
  }
  if (blocks.length === 0) lines.push("No block IDs supplied (partial).");
  if (blocks.length > shown.length)
    lines.push(
      `Partial preview. Other IDs: ${blocks
        .slice(shown.length)
        .map((b) => b.id)
        .join(", ")}`,
    );
  return lines;
}

const Property = z.looseObject({
  id: PropertyId,
  type: z.enum([
    "title",
    "rich_text",
    "select",
    "multi_select",
    "status",
    "checkbox",
    "date",
    "number",
    "unique_id",
    "people",
    "relation",
    "email",
    "phone_number",
    "created_by",
    "last_edited_by",
    "created_time",
    "last_edited_time",
    "formula",
  ]),
});
const Incomplete = z.object({
  value: z.unknown(),
  incomplete: z.literal(true),
});
function propertyPreview(ids: string[], properties: Record<string, unknown>) {
  const lines = ["Changed properties (latest values, not a diff):"];
  const shown = ids.slice(0, MAX_PROPERTY_PREVIEWS);
  const byId = new Map<string, string>();
  for (const [name, value] of Object.entries(properties)) {
    const property = Property.safeParse(value).data;
    if (
      !property ||
      !shown.includes(property.id) ||
      !Object.hasOwn(property, property.type)
    )
      continue;
    const result = propertyValue(property);
    const partial = Incomplete.safeParse(result).data;
    const latest = partial ? partial.value : result;
    if (latest === undefined) continue;
    const text = typeof latest === "string" ? latest : JSON.stringify(latest);
    byId.set(
      property.id,
      `${shorten(name, 80)}: ${shorten(text, 250)}${partial ? " (partial)" : ""}`,
    );
  }
  for (const id of shown)
    lines.push(`${id}: ${byId.get(id) ?? "unavailable (partial)"}`);
  if (ids.length === 0) lines.push("No property IDs supplied (partial).");
  if (ids.length > shown.length)
    lines.push(
      `Partial preview. Other IDs: ${ids.slice(shown.length).join(", ")}`,
    );
  return lines;
}

export async function readNotionEvent(
  request: ProviderRequest,
  event: NotionEvent,
): Promise<{ name: string; preview: string } | undefined> {
  const { name, properties } = await readPage(request, event.pageId);
  const readBlock = pageBlocks(
    request,
    event.pageId,
    event.event === "notion.comment",
  );
  const details =
    event.type === "comment.created"
      ? await commentPreview(request, event, readBlock)
      : event.type === "page.content_updated"
        ? await blockPreview(event.blocks, readBlock)
        : propertyPreview(event.properties, properties);
  if (!details) return undefined;
  const authors = event.authors.map(({ type, id }) => `${type} ${id}`);
  const preview = [
    `page: https://app.notion.com/p/${event.pageId.replaceAll("-", "")}`,
    `title: ${name}`,
    `event: ${event.type} at ${new Date(event.time).toISOString()}`,
    `authors: ${authors.join(", ")}`,
    ...details,
  ].join("\n");
  return { name, preview };
}
