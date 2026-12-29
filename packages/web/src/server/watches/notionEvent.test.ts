import { describe, expect, it } from "vite-plus/test";

import {
  ClientError,
  type ProviderRequest,
} from "@/server/connections/clients/contracts";
import { notionHeaders } from "@/server/connections/clients/notion";

import {
  checkNotionPage,
  NotionAccessError,
  parseNotionEvent,
  readNotionEvent,
} from "./notionEvent";

const pageId = "aaaa1111-2222-4333-8444-555555555555";
const hex = pageId.replaceAll("-", "");
const commentId = "bbbb1111-2222-4333-8444-555555555555";
const discussionId = "cccc1111-2222-4333-8444-555555555555";
const blockId = "dddd1111-2222-4333-8444-555555555555";
const other = "eeee1111-2222-4333-8444-555555555555";
const person = { id: "aaaa2222-2222-4333-8444-555555555555", type: "person" };
const bot = { id: "bbbb2222-2222-4333-8444-555555555555", type: "bot" };
const common = {
  id: "cccc2222-2222-4333-8444-555555555555",
  authors: [person],
  timestamp: "2026-05-03T11:30:54.125Z",
};
const created = {
  ...common,
  type: "comment.created",
  entity: { type: "comment", id: commentId },
  data: {
    parent: { type: "page", id: pageId },
    page_id: pageId,
    discussion_id: discussionId,
  },
};
const updated = {
  ...common,
  type: "page.content_updated",
  entity: { type: "page", id: pageId },
  data: { updated_blocks: [{ id: blockId, type: "block" }] },
};
const changed = {
  ...updated,
  type: "page.properties_updated",
  data: { updated_properties: ["title", "a%3Ab"] },
};
const page = {
  object: "page",
  id: pageId,
  properties: {
    Name: { id: "title", type: "title", title: [{ plain_text: "Launch" }] },
    Stage: { id: "a%3Ab", type: "status", status: { name: "Ready" } },
    Files: { id: "docs", type: "files", files: [{ name: "private.pdf" }] },
    Other: { id: "other", type: "number", number: 6789 },
  },
};
const parent = { type: "page_id", page_id: pageId };
const comment = {
  object: "comment",
  id: commentId,
  discussion_id: discussionId,
  parent,
  rich_text: [{ plain_text: "Latest comment" }],
};
const block = {
  object: "block",
  id: blockId,
  type: "paragraph",
  parent,
  paragraph: { rich_text: [{ plain_text: "Latest paragraph" }] },
};
const forbidden = new ClientError("Forbidden", undefined, 403);
const missing = new ClientError("Missing", undefined, 404);
const busy = new ClientError("Busy", undefined, 429);

function read(payload: unknown, ...responses: unknown[]) {
  const event = parseNotionEvent(payload);
  if (!event) throw new Error("Expected a supported event");
  return readNotionEvent(provider(page, ...responses).request, event);
}
function provider(...responses: unknown[]) {
  const paths: string[] = [];
  const request: ProviderRequest = ({ method, url, headers }) => {
    expect(method).toBe("GET");
    expect(headers).toEqual(notionHeaders);
    const root = "https://api.notion.com/v1/";
    expect(url.startsWith(root)).toBe(true);
    paths.push(url.slice(root.length));
    const next = responses.shift();
    if (next instanceof Error) return Promise.reject(next);
    if (next === undefined) throw new Error(`Unexpected request: ${url}`);
    return Promise.resolve(Response.json(next));
  };
  return { request, paths };
}

describe("parseNotionEvent", () => {
  it("normalizes routing IDs and retains metadata, not webhook content", () => {
    const event = parseNotionEvent({
      ...created,
      authors: [{ ...person, name: "Ignore" }, bot],
      data: { ...created.data, page_id: hex.toUpperCase(), text: "Ignore" },
      title: "Ignore",
    });
    expect(event).toEqual({
      id: common.id,
      event: "notion.comment",
      type: created.type,
      pageId,
      time: Date.parse(common.timestamp),
      authors: [person, bot],
      commentId,
      discussionId,
      parent: created.data.parent,
    });
    for (const payload of [updated, changed])
      expect(parseNotionEvent(payload)).toMatchObject({
        event: "notion.edit",
        type: payload.type,
        pageId,
      });
  });

  it("ignores unsupported, malformed, oversized and bot-only events", () => {
    const many = Array.from({ length: 101 }, () => person);
    for (const payload of [
      null,
      { ...created, id: "" },
      { ...created, timestamp: "2026-02-30T00:00:00Z" },
      { ...created, type: "comment.updated" },
      { ...created, type: "comment.deleted" },
      { ...created, entity: updated.entity },
      { ...created, data: { ...created.data, page_id: other } },
      { ...created, data: { ...created.data, discussion_id: "../comments" } },
      { ...created, authors: [] },
      { ...created, authors: [bot], accessible_by: [person] },
      { ...created, authors: [{ ...person, id: "unknown" }, bot] },
      { ...created, authors: many },
      { ...updated, type: "page.created" },
      { ...updated, type: "page.moved" },
      { ...updated, entity: created.entity },
      { ...updated, data: { updated_blocks: [blockId] } },
      {
        ...updated,
        data: {
          updated_blocks: many.flatMap(() => updated.data.updated_blocks),
        },
      },
      { ...changed, data: {} },
      { ...changed, data: { updated_properties: many.map(() => "title") } },
      { ...changed, data: { updated_properties: ["https://example.org"] } },
    ])
      expect(parseNotionEvent(payload)).toBeUndefined();
  });
});

describe("checkNotionPage", () => {
  it.each([
    pageId,
    hex.toUpperCase(),
    `https://app.notion.com/p/${hex}`,
    `https://example.notion.site/Example-${hex}?source=copy_link`,
    `https://www.notion.so/${other}?p=${hex}`,
  ])("checks the exact page for %s", async (target) => {
    const { request, paths } = provider(page);
    await expect(
      checkNotionPage(request, target, "notion.edit"),
    ).resolves.toEqual({
      id: pageId,
      name: "Launch",
    });
    expect(paths).toEqual([`pages/${pageId}`]);
  });

  it("rejects ambiguous links and non-page targets before any requests", async () => {
    const { request, paths } = provider();
    for (const target of [
      `collection://${pageId}`,
      `https://www.notion.so/${hex}#${blockId}`,
      `https://www.notion.so/${hex}?p=unknown`,
      `https://www.notion.so/${hex}?p=${hex}&p=${other}`,
      `https://notion.so.example.com/${hex}`,
      `https://example.com@notion.so/${hex}`,
      `https://notion.so/p/1${hex}`,
      `http://notion.so/${hex}`,
      "../pages",
    ])
      await expect(
        checkNotionPage(request, target, "notion.edit"),
      ).rejects.toThrow(ClientError);
    expect(paths).toEqual([]);
  });

  it("probes the page's comments for a comment watch", async () => {
    const { request, paths } = provider(page, { results: [] });
    await checkNotionPage(request, pageId, "notion.comment");
    expect(paths).toEqual([
      `pages/${pageId}`,
      `comments?block_id=${pageId}&page_size=1`,
    ]);
  });

  it("pauses for confirmed access loss, not a transient or unexpected response", async () => {
    const check = (...responses: unknown[]) =>
      checkNotionPage(provider(...responses).request, pageId, "notion.comment");
    for (const error of [forbidden, missing])
      await expect(check(error)).rejects.toMatchObject({ problem: "page" });
    await expect(check(page, forbidden)).rejects.toMatchObject({
      problem: "comments",
    });
    await expect(check(page, busy)).rejects.toBe(busy);
    await expect(check({ ...page, id: other })).rejects.not.toBeInstanceOf(
      NotionAccessError,
    );
  });
});

describe("readNotionEvent", () => {
  it("fetches the precise comment, never text or links from the delivery", async () => {
    const event = parseNotionEvent({ ...created, text: "Fake comment" });
    if (!event) throw new Error("Expected comment");
    const { request, paths } = provider(page, {
      ...comment,
      rich_text: [
        ...comment.rich_text,
        {
          plain_text:
            " https://files.example.org/a?X-Amz-Credential=1&X-Amz-Signature=2",
        },
        { plain_text: ` ${"x".repeat(2000)}` },
      ],
      attachments: [{ file: { url: "do-not-show" } }],
    });
    const result = await readNotionEvent(request, event);
    expect(paths).toEqual([`pages/${pageId}`, `comments/${commentId}`]);
    expect(result?.name).toBe("Launch");
    for (const part of [
      `https://app.notion.com/p/${hex}`,
      "Launch",
      created.type,
      common.timestamp,
      person.id,
      commentId,
      discussionId,
      `page ${pageId}`,
      "Latest comment",
      "partial",
    ])
      expect(result?.preview).toContain(part);
    expect(result?.preview).not.toMatch(
      /Fake|files\.example|X-Amz|do-not-show/u,
    );
    expect(result?.preview.length).toBeLessThan(1600);
  });

  it("skips missing, partial, relocated and mismatched comments", async () => {
    for (const response of [
      missing,
      { object: "comment", id: commentId },
      { ...comment, original_content_deleted: true },
      { ...comment, id: other },
      { ...comment, discussion_id: other },
      { ...comment, parent: { ...parent, page_id: other } },
      { ...comment, property_id: "title" },
    ])
      await expect(read(created, response)).resolves.toBeUndefined();
    await expect(
      read(created, forbidden, { results: [] }),
    ).resolves.toBeUndefined();
    await expect(read(created, forbidden, forbidden)).rejects.toMatchObject({
      problem: "comments",
    });
    await expect(read(created, busy)).rejects.toBe(busy);
  });

  it("requires a matching property ID for a property comment", async () => {
    const property_id = "a%3Ab";
    const payload = { ...created, data: { ...created.data, property_id } };
    await expect(read(payload, comment)).resolves.toBeUndefined();
    const result = await read(payload, { ...comment, property_id });
    expect(result?.preview).toContain(`property ${property_id}`);
  });

  it("checks the whole parent chain before using block comments or edits", async () => {
    const payload = {
      ...created,
      data: { ...created.data, parent: { type: "block", id: blockId } },
    };
    const reply = {
      ...comment,
      parent: { type: "block_id", block_id: blockId },
    };
    const nested = { ...block, parent: { type: "block_id", block_id: other } };
    const ancestor = { ...block, id: other };
    const result = await read(payload, reply, nested, ancestor);
    expect(result?.preview).toContain(`block ${blockId}`);
    expect((await read(updated, nested, ancestor))?.preview).toContain(
      "Latest paragraph",
    );
    for (const invalid of [
      missing,
      { ...ancestor, type: "child_page" },
      { ...ancestor, parent: { ...parent, page_id: other } },
      { ...ancestor, parent: nested.parent },
    ]) {
      await expect(
        read(payload, reply, nested, invalid),
      ).resolves.toBeUndefined();
      const edit = await read(updated, nested, invalid);
      expect(edit?.preview).toContain(`${blockId}: unavailable`);
      expect(edit?.preview).not.toContain("Latest paragraph");
    }
    await expect(read(updated, nested, busy)).rejects.toBe(busy);
  });

  it("verifies a deeply nested comment beyond the edit preview budget", async () => {
    const payload = {
      ...created,
      data: { ...created.data, parent: { type: "block", id: blockId } },
    };
    const reply = {
      ...comment,
      parent: { type: "block_id", block_id: blockId },
    };
    const ids = Array.from({ length: 9 }, (_, i) =>
      i === 0 ? blockId : blockId.slice(0, -2) + String(10 + i),
    );
    const ancestors = ids.map((id, i) => ({
      ...block,
      id,
      parent: ids[i + 1] ? { type: "block_id", block_id: ids[i + 1] } : parent,
    }));
    expect((await read(payload, reply, ...ancestors))?.preview).toContain(
      `block ${blockId}`,
    );
  });
  it("limits content requests while keeping the remaining IDs", async () => {
    const updated_blocks = Array.from({ length: 6 }, (_, index) => ({
      id: blockId.slice(0, -1) + String(index),
      type: "block",
    }));
    const responses = updated_blocks
      .slice(0, 5)
      .map(({ id }) => ({ ...block, id }));
    const result = await read(
      { ...updated, data: { updated_blocks } },
      ...responses,
    );
    expect(result?.preview).toContain(`Partial preview. Other IDs: ${blockId}`);
  });

  it("does not follow child page links and marks missing blocks", async () => {
    const updated_blocks = [
      { id: other, type: "page" },
      { id: blockId, type: "block" },
    ];
    const result = await read(
      { ...updated, data: { updated_blocks } },
      missing,
    );
    expect(result?.preview).toContain(`${other}: unavailable`);
    expect(result?.preview).toContain(`${blockId}: unavailable`);
  });

  it("previews only the changed property IDs and marks omitted files", async () => {
    const updated_properties = [...changed.data.updated_properties, "docs"];
    const result = await read({ ...changed, data: { updated_properties } });
    expect(result?.preview).toContain("title: Name: Launch");
    expect(result?.preview).toContain("a%3Ab: Stage: Ready");
    expect(result?.preview).toContain("docs: unavailable (partial)");
    expect(result?.preview).not.toMatch(/private\.pdf|6789/u);
  });
});
