import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  defaultAccess,
  type ConnectionAccess,
} from "@/definitions/connection.defn";
import { notionTools } from "@/server/agent/notionTools";
import { notionTarget } from "@/server/connections/clients/notion";
import {
  propertyValue,
  withoutSignatures,
} from "@/server/connections/clients/notionValues";
import { oauthJsonResponse } from "@/server/oauth/fakeOAuthServer";
import { OAuthTestHttp } from "@/server/oauth/oauthLifecycleTestUtils";
import { useTestDependencies } from "@/server/testUtils";

const id = "11111111-2222-4333-8444-555555555555";
const other = "66666666-7777-4888-9999-aaaaaaaaaaaa";
const all = { ...defaultAccess, write: true };
const bot = {
  id: "bot-1",
  type: "bot",
  name: "Recipes",
  bot: { owner: { type: "workspace" }, workspace_name: "Example workspace" },
};
const page = {
  object: "page",
  id,
  url: `https://www.notion.so/Private-title-${id.replaceAll("-", "")}`,
  properties: {
    Name: { type: "title", title: [{ plain_text: "Private title" }] },
    Status: { type: "status", status: { name: "Done" } },
    Related: { type: "relation", relation: [{ id: other }], has_more: true },
  },
};
const content = (markdown: string, unknown: string[] = []) => ({
  object: "page_markdown",
  id,
  markdown,
  truncated: unknown.length > 0,
  unknown_block_ids: unknown,
});
const missing = () =>
  oauthJsonResponse({ message: "Could not find secret-name" }, 404);

describe("notion tools", () => {
  const http = new OAuthTestHttp();
  const { getContainer, nukeAppState } = useTestDependencies({
    oauthHttp: http.http,
  });
  afterEach(() => {
    http.requests.length = 0;
    nukeAppState();
  });
  async function setup(access: ConnectionAccess = all) {
    const deps = getContainer().cradle;
    http.handler = () => oauthJsonResponse(bot);
    const added = await deps.connections.change(
      {
        action: "connect",
        provider: "notion",
        token: "example-token",
        access,
      },
      "session",
    );
    expect(added.isOk()).toBe(true);
    http.requests.length = 0;
    const tools = notionTools(deps);
    async function run(name: string, args: Record<string, unknown>) {
      const tool = tools.find((t) => t.name === name);
      if (!tool) throw new Error("Missing tool");
      const result = await tool.execute(
        { connection: "notion/1", ...args } as never,
        {} as ToolExecutionApi,
        BACKGROUND_CONTEXT,
      );
      return (result.output ?? [])
        .map((block) => (block.type === "text" ? block.text : ""))
        .join("");
    }
    return { run, deps, tools };
  }
  function reply(routes: Record<string, unknown>) {
    http.handler = ({ url, init }) => {
      const key = `${init.method} ${new URL(url).pathname.slice(4)}`;
      return key in routes ? oauthJsonResponse(routes[key]) : missing();
    };
  }

  it("blocks changes with Change off and reads with Read off, without a request", async () => {
    const readOnly = await setup();
    const { deps, tools } = readOnly;
    const change = (access: ConnectionAccess) => {
      const [item] = deps.connections.list().connections;
      if (!item) throw new Error("Missing connection");
      return deps.connections.change(
        { ...item, action: "access", access, signIn: false },
        "session",
      );
    };
    await change(defaultAccess);
    for (const [name, args] of [
      ["notion_create", { page: id, title: "New" }],
      ["notion_edit", { page: id, content: "New" }],
      ["notion_comment", { page: id, text: "Hello" }],
    ] as const)
      expect(await readOnly.run(name, args)).toContain("Change is off");
    await change({ ...all, read: false });
    for (const [name, args] of [
      ["notion_search", {}],
      ["notion_read", { target: id }],
      ["notion_query", { database: id }],
      ["notion_edit", { page: id, replace: [{ old: "a", new: "b" }] }],
    ] as const)
      expect(await readOnly.run(name, args)).toContain("Read is off");
    expect(http.requests).toHaveLength(0);
    expect(tools.filter((t) => t.replay === "safe").map((t) => t.name)).toEqual(
      ["notion_search", "notion_read", "notion_query"],
    );
  });
  it("reads properties and content, and tells empty, partial and hidden pages apart", async () => {
    const { run, deps } = await setup();
    const body = `GET pages/${id}/markdown`;
    reply({
      [`GET pages/${id}`]: page,
      [body]: content(
        "Hello ![a](https://files.example.com/a.png?X-Amz-Credential=1&X-Amz-Signature=2) [b](https://example.com/doc?id=5&signature=required)",
      ),
    });
    const full = await run("notion_read", { target: page.url });
    expect(full).toContain('"Status":"Done"');
    expect(full).toContain(`{"value":["${other}"],"incomplete":true}`);
    expect(full).toContain(
      "Hello ![a](https://files.example.com/a.png?signature-removed) [b](https://example.com/doc?id=5&signature=required)",
    );
    expect(full).toContain("<<<untrusted");
    expect(full).not.toContain("example-token");
    expect(http.requests[0]?.init.headers).toMatchObject({
      "Notion-Version": "2026-12-01",
      Authorization: "Bearer example-token",
    });
    reply({ [`GET pages/${id}`]: page, [body]: content("") });
    expect(await run("notion_read", { target: id })).toContain(
      "This page is empty.",
    );
    reply({ [`GET pages/${id}`]: page, [body]: content("", [other]) });
    const partial = await run("notion_read", { target: id });
    expect(partial).toContain("Part of the content is missing");
    expect(partial).toContain(`"missingBlocks":["${other}"]`);
    expect(partial).not.toContain("This page is empty");
    for (const length of [99, 100]) {
      reply({
        [`GET pages/${id}`]: page,
        [body]: content(
          "",
          Array.from({ length }, () => other),
        ),
      });
      const result = await run("notion_read", { target: id });
      expect(result.includes("More blocks can be missing")).toBe(
        length === 100,
      );
    }
    http.handler = missing;
    const hidden = await run("notion_read", { target: id });
    expect(hidden).toContain("Not found, or not shared with notion/1");
    expect(hidden).not.toMatch(/secret-name|empty/u);
    expect(deps.connections.list().connections[0]?.status).toBe("connected");
  });
  it("reads a block from a link, and a hidden block by its ID", async () => {
    const { run } = await setup();
    reply({ [`GET pages/${other}/markdown`]: content("Part") });
    const link = `https://www.notion.so/${id.replaceAll("-", "")}#${other.replaceAll("-", "")}`;
    expect(await run("notion_read", { target: link })).toContain("Part");
    expect(http.requests).toHaveLength(1);
    expect(await run("notion_read", { target: other })).toContain("Part");
  });
  it("shows columns, and lists or requires a data source", async () => {
    const { run } = await setup();
    const database = {
      object: "database",
      id,
      title: [{ plain_text: "Tasks" }],
      data_sources: [{ id: other, name: "Main" }],
    };
    const source = {
      object: "data_source",
      id: other,
      title: [],
      properties: {
        "Task name": { id: "x", type: "title", title: {} },
        Status: { type: "status", status: { options: [{ name: "Done" }] } },
      },
    };
    const query = `POST data_sources/${other}/query`;
    const rows = { results: [page], next_cursor: null };
    reply({
      [`GET databases/${id}`]: database,
      [`GET data_sources/${other}`]: source,
      [query]: rows,
    });
    expect(await run("notion_read", { target: id })).toContain(
      '{"name":"Status","type":"status","options":["Done"]}',
    );
    const filter = { property: "Status", status: { equals: "Done" } };
    expect(
      await run("notion_query", { database: id, filter, columns: ["Status"] }),
    ).toContain('"Status":"Done"');
    const sent = http.requests.at(-1);
    expect(
      new URL(sent?.url ?? "").searchParams.getAll("filter_properties"),
    ).toEqual(["Task name", "Status"]);
    expect(sent?.body).toEqual({ filter, page_size: 50 });
    reply({ [query]: { results: [], next_cursor: null } });
    expect(await run("notion_query", { database: other })).toContain(
      "No rows match.",
    );
    reply({
      [query]: { ...rows, request_status: { type: "incomplete" } },
    });
    expect(await run("notion_query", { database: other })).toContain("10,000");
    reply({
      [`GET databases/${id}`]: {
        ...database,
        data_sources: [
          { id, name: "Private A" },
          { id: other, name: "Private B" },
        ],
      },
    });
    const choice = await run("notion_query", { database: id });
    expect(choice).toContain("several data sources");
    expect(choice.indexOf("Private A")).toBeGreaterThan(
      choice.indexOf("<<<untrusted"),
    );
    reply({ [`GET databases/${id}`]: { ...database, data_sources: [] } });
    expect(await run("notion_read", { target: id })).toContain("not shared");
    http.handler = missing;
    expect(await run("notion_query", { database: id })).toContain("Not found");
  });
  it("explains empty search results", async () => {
    const { run } = await setup();
    http.handler = () => oauthJsonResponse({ results: [], next_cursor: null });
    expect(
      await run("notion_search", { query: "soup", type: "database" }),
    ).toContain("No titles match.");
    expect(http.requests[0]?.body).toMatchObject({
      query: "soup",
      filter: { property: "object", value: "data_source" },
    });
  });
  it("creates pages and comments with the fixed Markdown version", async () => {
    const { run } = await setup();
    http.handler = () => oauthJsonResponse(page);
    await run("notion_create", { page: id, title: "Soup", content: "Hot" });
    expect(http.requests.at(-1)?.body).toEqual({
      parent: { type: "page_id", page_id: id },
      properties: { title: { title: [{ text: { content: "Soup" } }] } },
      markdown: "Hot",
      markdown_version: "v2",
    });
    expect(await run("notion_create", { title: "Soup" })).toContain(
      "either page or database",
    );
    http.handler = () =>
      oauthJsonResponse({ id: "c", discussion_id: other, rich_text: [] });
    expect(
      await run("notion_comment", { discussion: other, text: "Hi" }),
    ).toContain(`"discussion":"${other}"`);
    expect(http.requests.at(-1)?.body).toEqual({
      discussion_id: other,
      markdown: "Hi",
      markdown_version: "v2",
    });
    expect(
      await run("notion_comment", { page: id, block: other, text: "Hi" }),
    ).toContain("Supply one of");
  });
  it("reports a dropped leading heading without another write or a read", async () => {
    const { run } = await setup({ ...all, read: false });
    http.handler = () => oauthJsonResponse({ id: other });
    const markdown = "# Ingredients\n\nCarrots";
    const result = await run("notion_create", {
      page: id,
      title: "Soup",
      content: markdown,
    });
    expect(result).toContain(other);
    expect(result).toContain(
      "Notion dropped the first heading from the page body",
    );
    expect(result).toContain("notion_edit");
    expect(result).not.toMatch(/Ingredients|Carrots/u);
    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]?.body).toMatchObject({ markdown });
  });
  it("warns only for a leading level-one heading on a created row", async () => {
    const { run } = await setup();
    reply({ "POST pages": page });
    const create = (text: string) =>
      run("notion_create", { database: other, content: text });
    const untitled = await create("\r\n# Ingredients");
    expect(untitled).toContain("heading_removed");
    expect(untitled).toContain("used it as the title if none was supplied");
    for (const text of [
      "Intro\n\n# Ingredients",
      "## Soup",
      "#recipe",
      "    # code",
    ]) {
      const result = await create(text);
      expect(result).toContain(id);
      expect(result).not.toContain("warnings");
    }
    http.handler = missing;
    const failed = await create("# Ingredients");
    expect(failed).toContain("not shared");
    expect(failed).not.toContain("heading_removed");
  });
  it("never allows an edit to remove subpages and reports partial matches", async () => {
    const { run } = await setup();
    http.handler = () =>
      oauthJsonResponse({
        ...content("Private body"),
        warnings: [{ code: "no_match", message: "Did not match b" }],
      });
    const replace = [{ old: "a", new: "b" }];
    const result = await run("notion_edit", { page: id, replace });
    expect(result).toContain("Did not match b");
    expect(result).not.toContain("Private body");
    expect(http.requests.at(-1)?.body).toMatchObject({
      update_content: {
        content_updates: [
          { old_str: "a", new_str: "b", replace_all_matches: false },
        ],
        allow_deleting_content: false,
      },
    });
    await run("notion_edit", { page: id, content: "New" });
    expect(http.requests.at(-1)?.body).toMatchObject({
      replace_content: { new_str: "New", allow_deleting_content: false },
    });
    expect(
      await run("notion_edit", { page: id, content: "New", title: "New" }),
    ).toContain("one kind of change");
  });
  it("returns no page content with Read off", async () => {
    const { run } = await setup({ ...all, read: false });
    http.handler = () => oauthJsonResponse(page);
    const updated = await run("notion_edit", { page: id, title: "New" });
    expect(updated).toContain(id);
    expect(updated).not.toMatch(/Private/iu);
    http.handler = () =>
      oauthJsonResponse({
        ...content("Private body"),
        warnings: [{ code: "x", message: "Private warning" }],
      });
    const insert = { content: "New", position: "end" };
    const inserted = await run("notion_edit", { page: id, insert });
    expect(inserted).toContain("Check the page.");
    expect(inserted).not.toContain("Private");
    http.handler = () =>
      oauthJsonResponse(
        {
          message: "Private message",
          additional_data: { block_limit: "block_creation" },
        },
        403,
      );
    const limited = await run("notion_edit", { page: id, insert });
    expect(limited).toContain("block limit");
    expect(limited).not.toMatch(/Private|Update content/u);
    for (const status of [400, 403]) {
      http.handler = () =>
        oauthJsonResponse({ message: "Private message" }, status);
      expect(
        await run("notion_edit", { page: id, content: "New" }),
      ).not.toContain("Private");
    }
    http.handler = () =>
      oauthJsonResponse({
        object: "database",
        id,
        data_sources: [
          { id, name: "Private A" },
          { id: other, name: "Private B" },
        ],
      });
    const created = await run("notion_create", { database: id, title: "x" });
    expect(created).toContain(other);
    expect(created).not.toContain("Private");
  });
  it("passes on rejected input as untrusted text and names a missing capability", async () => {
    const { run, deps } = await setup();
    http.handler = () => oauthJsonResponse({ message: "No column Foo" }, 400);
    const rejected = await run("notion_edit", { page: id, title: "x" });
    expect(rejected.indexOf("No column Foo")).toBeGreaterThan(
      rejected.indexOf("<<<untrusted"),
    );
    http.handler = () => oauthJsonResponse({ message: "Restricted" }, 403);
    expect(await run("notion_read", { target: id, comments: true })).toContain(
      '"Read comments"',
    );
    expect(await run("notion_comment", { page: id, text: "x" })).toContain(
      '"Insert comments"',
    );
    expect(deps.connections.list().connections[0]?.status).toBe("connected");
    http.handler = () => oauthJsonResponse({}, 401);
    expect(await run("notion_search", {})).toContain("rejected the token");
    expect(deps.connections.list().connections[0]?.status).toBe("reconnect");
  });
  it.each([
    ["notion_search", {}, 429, "0", 3, "busy"],
    ["notion_edit", { page: id, title: "x" }, 529, "0", 3, "busy"],
    ["notion_search", {}, 429, "61", 1, "in 61 seconds"],
    ["notion_search", {}, 503, "0", 3, "could not answer"],
    ["notion_edit", { page: id, title: "x" }, 503, "0", 1, "unknown"],
  ] as const)(
    "%s %j retries a %i after %s seconds up to %i requests",
    async (name, args, status, wait, requests, message) => {
      const { run } = await setup();
      http.handler = () =>
        oauthJsonResponse({}, status, { "retry-after": wait });
      expect(await run(name, args)).toContain(message);
      expect(http.requests).toHaveLength(requests);
    },
  );
  it("stops retrying when all waits together would pass 60 seconds", async () => {
    const { run } = await setup();
    const asked = ["1", "60"];
    http.handler = () =>
      oauthJsonResponse({}, 429, { "retry-after": asked.shift() ?? "0" });
    expect(await run("notion_search", {})).toContain("in 60 seconds");
    expect(http.requests).toHaveLength(2);
  });
  it("does not call a shared page missing when only its content fails", async () => {
    const { run } = await setup();
    http.handler = ({ url }) =>
      url.includes("/markdown")
        ? oauthJsonResponse({ message: "Page too large" }, 400)
        : url.includes(`/pages/${id}`)
          ? oauthJsonResponse(page)
          : missing();
    const result = await run("notion_read", { target: id });
    expect(result).toContain("Page too large");
    expect(result).not.toContain("not shared");
  });
  it("reports a created comment when Notion returns only its ID", async () => {
    const { run } = await setup();
    http.handler = () => oauthJsonResponse({ object: "comment", id: "c" });
    expect(await run("notion_comment", { page: id, text: "Hi" })).toContain(
      '{"id":"c"}',
    );
    http.requests.length = 0;
    expect(
      await run("notion_comment", {
        discussion: `https://www.notion.so/${id}?d=${other}`,
        text: "Hi",
      }),
    ).toContain("discussion ID");
    expect(http.requests).toHaveLength(0);
  });
  it("creates a row without the permission to read content", async () => {
    const { run } = await setup();
    let status = 200;
    http.handler = ({ init }) =>
      init.method === "GET"
        ? oauthJsonResponse({}, 403)
        : oauthJsonResponse(page, status);
    const input = { database: other, title: "Soup" };
    expect(await run("notion_create", input)).toContain(id);
    expect(http.requests.at(-1)?.body).toMatchObject({
      parent: { type: "data_source_id", data_source_id: other },
    });
    status = 404;
    const failed = await run("notion_create", input);
    expect(failed).toContain('"Read content"');
    expect(failed).toContain("not shared");
  });
  it("marks values that Notion did not compute or load in full", () => {
    const rollup = (value: unknown) =>
      propertyValue({ type: "rollup", rollup: value });
    expect(rollup({ type: "unsupported", unsupported: {} })).toMatchObject({
      note: "Notion did not compute this value.",
    });
    expect(
      rollup({
        type: "array",
        array: Array.from({ length: 25 }, () => ({
          type: "number",
          number: 1,
        })),
      }),
    ).toMatchObject({ incomplete: true });
    expect(rollup({ type: "number", number: 3 })).toBe(3);
  });
  it("removes the signature of a file whose name has parentheses", () => {
    expect(
      withoutSignatures(
        "![a](https://files.example.com/a(1).png?X-Amz-Credential=1&X-Amz-Signature=2)",
      ),
    ).toBe("![a](https://files.example.com/a(1).png?signature-removed)");
  });
  it("handles long text full of link starts quickly", () => {
    const text = "https://a?".repeat(200_000);
    const start = performance.now();
    expect(withoutSignatures(text)).toBe(text);
    expect(performance.now() - start).toBeLessThan(1000);
  });
  it("accepts Notion links and rejects other targets", () => {
    const hex = id.replaceAll("-", "");
    for (const target of [
      id,
      hex,
      `collection://${id}`,
      `https://www.notion.so/workspace/Some-title-${hex}?v=${other}`,
      `https://app.notion.com/p/${hex}`,
      `https://www.notion.so/${other}?p=${hex}`,
    ])
      expect(notionTarget(target)).toEqual({ id });
    for (const target of [
      `https://example.com/${hex}`,
      `https://notion.so.example.com/${hex}`,
      "../users/me",
      "Recipes",
    ])
      expect(() => notionTarget(target)).toThrow("Notion link or ID");
  });
});
