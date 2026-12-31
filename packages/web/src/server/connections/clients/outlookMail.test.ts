import { describe, expect, test } from "vite-plus/test";

import { ClientError, type ProviderRequest } from "./contracts";
import { createOutlookMail } from "./outlookMail";

function simulate(
  ...responses: (Response | Error | Record<string, unknown>)[]
) {
  const calls: Parameters<ProviderRequest>[0][] = [];
  const request: ProviderRequest = (input) => {
    calls.push(input);
    const result = responses.shift();
    if (!result || result instanceof Error)
      return Promise.reject(result ?? new Error("Unexpected request"));
    return Promise.resolve(
      result instanceof Response ? result : Response.json(result),
    );
  };
  return {
    mail: createOutlookMail(request, {
      name: "me@example.org",
      personal: false,
    }),
    calls,
    steps: () =>
      calls.map(
        ({ method, url }) =>
          `${method} ${new URL(url).pathname.replace("/v1.0/me", "")}`,
      ),
    query: (index: number) => new URL(calls[index]?.url ?? "").searchParams,
    body(index: number): unknown {
      const value = calls[index]?.body;
      if (typeof value !== "string") throw new Error("Expected a JSON body");
      return JSON.parse(value) as unknown;
    },
  };
}

const mutable = "AQMkExample-Message_1==";
const immutable = "AAkAExample-Message_1=";
const recipient = (address: string) => ({ emailAddress: { address } });
const message = {
  id: "m1",
  conversationId: "c1",
  parentFolderId: "f1",
  categories: ["Blue"],
  isRead: false,
  isDraft: false,
  from: recipient("sam@example.org"),
  toRecipients: [recipient("me@example.org")],
  subject: "Invoice",
  bodyPreview: "First line",
  receivedDateTime: "2026-02-01T10:00:00Z",
  body: { content: "Invoice 1" },
};
const hit = {
  ...message,
  id: mutable,
  internetMessageId: "<invoice+1@example.org>",
  changeKey: "CQAAExample1==",
};
const candidate = { ...hit, id: immutable };
const matched = {
  responses: [{ id: "0", status: 200, body: { value: [candidate] } }],
};
const file = {
  "@odata.type": "#microsoft.graph.fileAttachment",
  id: "a",
  name: "file.bin",
  size: 3,
};
const attached = {
  ...file,
  "@odata.type": "#microsoft.graph.itemAttachment",
  name: "Invoice",
};
const cloud = {
  ...file,
  "@odata.type": "#microsoft.graph.referenceAttachment",
};
const download = { messageId: "m1", attachmentId: "a" };
const draft = { isDraft: true, "@odata.etag": 'W/"v1"' };
const created = { id: "d1" };
const accepted = () => new Response(null, { status: 202 });
const deleted = () => new Response(null, { status: 204 });
const input = { body: "Thank you", to: ["sam@example.org"] };
const small = { name: "notes.txt", data: Buffer.from("hi") };
const uploadUrl = "https://outlook.office.com/upload?ticket=synthetic";
const large = { name: "report.bin", data: new Uint8Array(3 * 1024 * 1024) };
const largeSend = { ...input, files: [large] };

describe("Outlook mail", () => {
  test("uses Graph search order, projects summaries and follows only the cursor", async () => {
    const query = "from:sam subject:invoice";
    const result = simulate(
      {
        value: [hit],
        "@odata.nextLink":
          "https://graph.microsoft.com/v1.0/me/messages?$skiptoken=second&$select=body",
      },
      matched,
      { value: [] },
    );
    const first = await result.mail.search({ query, limit: 5 });
    expect(first.messages).toEqual([
      {
        id: immutable,
        threadId: "c1",
        from: "sam@example.org",
        to: "me@example.org",
        date: message.receivedDateTime,
        subject: "Invoice",
        snippet: "First line",
        labels: ["folder:f1", "category:Blue", "UNREAD"],
      },
    ]);
    expect(result.query(0).get("$search")).toBe('"from:sam subject:invoice"');
    expect(result.query(0).get("$top")).toBe("5");
    expect(result.query(0).has("$orderby")).toBe(false);
    expect(first.next).toBeTruthy();
    expect(first.note).toContain("Junk Email and Deleted Items");
    const second = await result.mail.search({
      query,
      pageToken: first.next ?? "",
    });
    expect(result.query(2).get("$skiptoken")).toBe("second");
    expect(result.query(2).get("$select")).toContain(
      "internetMessageId,changeKey",
    );
    expect(second.messages).toEqual([]);
    expect(second.note).toContain("folder:junkemail");
    expect(second.note).toContain("folder:deleteditems");
    expect(result.calls).toHaveLength(3);
  });

  test.each(["archive", "junkemail"])(
    "uses the folder ID after moving a search hit to %s, even when a direct read echoes its old ID",
    async (destination) => {
      const result = simulate(
        hit,
        { value: [hit] },
        matched,
        { id: immutable },
        { ...candidate, parentFolderId: destination },
      );
      const [original] = await result.mail.read({ messageId: mutable });
      expect(original?.id).toBe(mutable);
      const { messages } = await result.mail.search({ query: "invoice" });
      const messageId = messages?.[0]?.id ?? "";
      expect(messageId).toBe(immutable);
      expect(messages?.[0]?.idMayChangeOnMove).toBeUndefined();
      expect(result.calls[2]).toMatchObject({
        method: "POST",
        url: "https://graph.microsoft.com/v1.0/$batch",
      });
      expect(result.body(2)).toMatchObject({
        requests: [
          {
            method: "GET",
            id: "0",
            headers: { Prefer: 'IdType="ImmutableId"' },
          },
        ],
      });
      expect(result.body(2)).toHaveProperty(
        "requests.0.url",
        expect.stringContaining("/me/mailFolders/f1/messages?"),
      );
      expect(
        await result.mail.organize({
          messageId,
          add: [`folder:${destination}`],
        }),
      ).toEqual({ id: messageId });
      const [moved] = await result.mail.read({ messageId });
      expect(moved?.labels).toContain(`folder:${destination}`);
      expect(result.steps().slice(3)).toEqual([
        "POST /messages/AAkAExample-Message_1%3D/move",
        "GET /messages/AAkAExample-Message_1%3D",
      ]);
    },
  );

  test("escapes folder and internet message IDs inside the batched filter", async () => {
    const special = {
      ...hit,
      parentFolderId: "AQMkFolder==",
      internetMessageId: "<o'hara+1&2@example.org>",
    };
    const result = simulate({ value: [special] }, { responses: [] });
    await result.mail.search({ query: "invoice" });
    const path = "/me/mailFolders/AQMkFolder%3D%3D/messages";
    const params =
      "%24select=id%2CparentFolderId%2CinternetMessageId%2CchangeKey&%24filter=internetMessageId%20eq%20%27%3Co%27%27hara%2B1%262%40example.org%3E%27&%24top=2";
    expect(result.body(1)).toHaveProperty(
      "requests.0.url",
      `${path}?${params}`,
    );
  });

  test("orders out-of-order batch replies by search rank and limits each batch to 20", async () => {
    const value = Array.from({ length: 21 }, (_, i) => ({
      ...hit,
      id: `AQMkExample${String(i)}`,
      parentFolderId: `folder${String(i)}`,
      changeKey: `key${String(i)}`,
    }));
    const replies = value.map((item, i) => ({
      id: String(i % 20),
      status: 200,
      body: { value: [{ ...item, id: `AAkAExample${String(i)}` }] },
    }));
    const result = simulate(
      { value },
      { responses: replies.slice(0, 20).reverse() },
      { responses: replies.slice(20) },
    );
    const page = await result.mail.search({ query: "invoice", limit: 21 });
    expect(page.messages?.map((m) => m.id)).toEqual(
      replies.map((r) => r.body.value[0]?.id),
    );
    expect(result.body(1)).toHaveProperty("requests.length", 20);
    expect(result.body(2)).toHaveProperty("requests.length", 1);
    expect(result.body(2)).toHaveProperty(
      "requests.0.url",
      expect.stringContaining("/mailFolders/folder20/messages?"),
    );
  });

  test("reports the longest wait for a throttled search batch", async () => {
    const result = simulate(
      { value: [hit, { ...hit, id: "second" }, { ...hit, id: "third" }] },
      {
        responses: [
          { id: "0", status: 200, body: message },
          { id: "1", status: 429, headers: { "retry-after": "15" } },
          { id: "2", status: 429, headers: { "Retry-After": "42" } },
        ],
      },
    );
    await expect(
      result.mail.search({ query: "invoice" }),
    ).rejects.toMatchObject({
      status: 429,
      message: "Outlook is busy. Try again in 42 seconds.",
    });
    expect(result.calls).toHaveLength(2);
  });

  test.each([
    ["multiple copies", { value: [candidate, { ...candidate, id: "other" }] }],
    ["another page", { value: [candidate], "@odata.nextLink": "?$skip=1" }],
    ["another version", { value: [{ ...candidate, changeKey: "other" }] }],
    ["another folder", { value: [{ ...candidate, parentFolderId: "other" }] }],
    [
      "another message",
      { value: [{ ...candidate, internetMessageId: "<other@example.org>" }] },
    ],
    ["unconverted ID", { value: [hit] }],
    ["no matches", { value: [] }],
  ] as const)(
    "keeps the original ID with a warning for %s",
    async (_, body) => {
      const result = simulate(
        { value: [hit] },
        { responses: [{ id: "0", status: 200, body }] },
      );
      const page = await result.mail.search({ query: "invoice" });
      expect(page.messages).toMatchObject([
        { id: mutable, idMayChangeOnMove: true },
      ]);
      expect(page.note).toContain("may stop working after a move");
      expect(page.note).toContain("mail_organize");
    },
  );

  test("keeps unresolved hits in order when a lookup is skipped or fails", async () => {
    const result = simulate(
      {
        value: [
          { ...hit, id: "draft", internetMessageId: null },
          hit,
          { ...hit, id: "third" },
          { ...hit, id: "no-key", changeKey: null },
        ],
      },
      {
        responses: [
          {
            id: "3",
            status: 200,
            body: { value: [{ ...candidate, changeKey: null }] },
          },
          { id: "2", status: 404, body: { error: "private" } },
          { id: "1", status: 200, body: { value: [candidate] } },
        ],
      },
    );
    const page = await result.mail.search({ query: "invoice" });
    expect(result.body(1)).toMatchObject({
      requests: [{ id: "1" }, { id: "2" }],
    });
    expect(page.messages).toMatchObject([
      { id: "draft", idMayChangeOnMove: true },
      { id: immutable },
      { id: "third", idMayChangeOnMove: true },
      { id: "no-key", idMayChangeOnMove: true },
    ]);
    expect(page.note).toContain("may stop working");
    expect(JSON.stringify(page)).not.toContain("private");
  });

  test.each(["junkemail", "deleteditems", "AQMkExample-Folder_1=="])(
    "lists %s by folder ID without using the search index",
    async (folderId) => {
      const query = `folder:${folderId}`;
      const result = simulate(
        {
          value: [{ ...message, id: immutable, parentFolderId: folderId }],
          "@odata.nextLink": "?$skip=7",
        },
        { value: [] },
      );
      const page = await result.mail.search({ query });
      expect(page.messages?.[0]?.id).toBe(immutable);
      expect(page.note).toContain("not filtered by text");
      await result.mail.search({ query, pageToken: page.next ?? "" });
      const list = `GET /mailFolders/${encodeURIComponent(folderId)}/messages`;
      expect(result.steps()).toEqual([list, list]);
      expect(result.query(0).has("$search")).toBe(false);
      expect(result.query(0).get("$orderby")).toBe("receivedDateTime desc");
      expect(result.query(1).get("$skip")).toBe("7");
      expect(result.calls[0]?.headers?.["Prefer"]).toContain(
        'IdType="ImmutableId"',
      );
    },
  );

  test("keeps folder text inside a quoted subject in the query", async () => {
    const query = 'subject:"shared folder: invoices"';
    const result = simulate({ value: [] });
    await result.mail.search({ query });
    expect(result.query(0).get("$search")).toBe(JSON.stringify(query));
  });

  test("never silently drops search terms or folder restrictions", async () => {
    const result = simulate();
    for (const query of [
      "folder:",
      "invoice folder:junkemail",
      "folder:deleteditems invoice",
    ]) {
      await expect(result.mail.search({ query })).rejects.toThrow(
        "without text filtering",
      );
    }
    expect(result.calls).toHaveLength(0);
  });

  test("lists nested folders with usable move IDs", async () => {
    const result = simulate(
      { value: [{ id: "root", displayName: "Invoices", childFolderCount: 1 }] },
      { value: [{ id: "child", displayName: "2026", childFolderCount: 0 }] },
    );
    expect(await result.mail.search({ labels: true })).toEqual({
      labels: [
        { name: "Invoices", id: "folder:root" },
        { name: "Invoices/2026", id: "folder:child" },
      ],
    });
    expect(result.steps()).toEqual([
      "GET /mailFolders",
      "GET /mailFolders/root/childFolders",
    ]);
  });

  test("reads a whole conversation, not a single page, with attachments in date order", async () => {
    const result = simulate(
      { conversationId: "c'1" },
      {
        value: [
          { ...message, id: "m2", receivedDateTime: "2026-02-02T10:00:00Z" },
        ],
        "@odata.nextLink": "?$skip=1",
      },
      {
        value: [
          {
            ...message,
            attachments: [file, attached, cloud],
            webLink: "https://outlook.example.org/message",
          },
        ],
      },
    );
    const messages = await result.mail.read({ messageId: "m1", thread: true });
    expect(messages.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(messages[0]?.text).toBe("Invoice 1");
    expect(messages[0]?.attachments).toEqual([
      { id: "a", name: "file.bin", size: 3 },
      { id: "a", name: "Invoice.eml", size: 3 },
      {
        id: "a",
        name: "file.bin",
        size: 3,
        link: "https://outlook.example.org/message",
      },
    ]);
    expect(result.query(1).get("$filter")).toBe("conversationId eq 'c''1'");
    expect(result.query(2).get("$skip")).toBe("1");
    expect(result.calls[2]?.headers?.["Prefer"]).toContain(
      'outlook.body-content-type="text"',
    );
  });

  test("includes reference links without opening them or allowing a cloud download", async () => {
    const sourceUrl = "https://files.example.org/report";
    const result = simulate(
      { ...message, attachments: [{ ...cloud, sourceUrl }] },
      cloud,
    );
    const [read] = await result.mail.read({ messageId: "m1" });
    expect(read?.attachments?.[0]?.link).toEqual(sourceUrl);
    await expect(result.mail.download(download)).rejects.toThrow("Cloud links");
    expect(result.steps()).toEqual([
      "GET /messages/m1",
      "GET /messages/m1/attachments/a",
    ]);
  });

  test("reads raw bytes and keeps an attached email as MIME even if its size changes", async () => {
    const data = new Uint8Array([0, 128, 255]);
    const result = simulate(
      file,
      new Response(data),
      attached,
      new Response("MIME"),
    );
    expect(await result.mail.download(download)).toEqual({
      name: "file.bin",
      data,
    });
    expect(result.calls[1]).toMatchObject({
      binary: true,
      url: "https://graph.microsoft.com/v1.0/me/messages/m1/attachments/a/$value",
    });
    expect((await result.mail.download(download)).name).toBe("Invoice.eml");
  });

  test.each([
    [64_197, 63_863],
    [730, 328],
    [156_373, 127_753],
    [24 * 1024 * 1024 + 1, 1024],
  ])(
    "keeps every byte when Graph reports %i bytes for a %i-byte file",
    async (size, length) => {
      const data = Uint8Array.from({ length }, (_, index) => index % 256);
      const result = simulate({ ...file, size }, new Response(data));
      const saved = await result.mail.download(download);
      expect(Buffer.from(saved.data).equals(data)).toBe(true);
    },
  );

  test("rejects oversized body bytes and partial responses regardless of metadata", async () => {
    const result = simulate(
      file,
      new Response(new Uint8Array(24 * 1024 * 1024 + 1)),
      file,
      new Response("no", { status: 206 }),
    );
    await expect(result.mail.download(download)).rejects.toThrow("24 MiB");
    await expect(result.mail.download(download)).rejects.toThrow(
      "download failed",
    );
  });

  test("merges categories with the current version and marks read before moving", async () => {
    const result = simulate(
      { categories: ["keep", "remove"], "@odata.etag": 'W/"v1"' },
      { id: "m1" },
      { id: "m2" },
    );
    expect(
      await result.mail.organize({
        messageId: "m1",
        add: ["folder:f2", "category:new"],
        remove: ["UNREAD", "category:remove"],
      }),
    ).toEqual({ id: "m2" });
    expect(result.steps()).toEqual([
      "GET /messages/m1",
      "PATCH /messages/m1",
      "POST /messages/m1/move",
    ]);
    expect(result.calls[1]?.headers?.["If-Match"]).toBe('W/"v1"');
    expect(result.body(1)).toEqual({
      isRead: true,
      categories: ["keep", "new"],
    });
    expect(result.body(2)).toEqual({ destinationId: "f2" });
  });

  test("resolves INBOX, archives and refuses ambiguous changes before writing", async () => {
    const result = simulate({ id: "m1" }, { id: "m1" });
    for (const add of [
      ["folder:A", "folder:B"],
      ["Blue"],
      ["category:"],
      ["UNREAD"],
    ])
      await expect(
        result.mail.organize({ messageId: "m1", add, remove: ["UNREAD"] }),
      ).rejects.toBeInstanceOf(ClientError);
    await result.mail.organize({ messageId: "m1", add: ["INBOX"] });
    await result.mail.organize({ messageId: "m1", remove: ["INBOX"] });
    expect(result.body(0)).toEqual({ destinationId: "inbox" });
    expect(result.body(1)).toEqual({ destinationId: "archive" });
  });
});

describe("Outlook drafts and sending", () => {
  test("direct send uses inline bytes at exactly 2 MiB and reports acceptance without a message ID", async () => {
    const result = simulate(accepted());
    const bytes = Buffer.alloc(2 * 1024 * 1024);
    expect(
      await result.mail.send({
        ...input,
        files: [{ ...small, data: bytes }],
      }),
    ).toEqual({ accepted: true });
    expect(result.steps()).toEqual(["POST /sendMail"]);
    expect(result.body(0)).toMatchObject({
      message: {
        toRecipients: [recipient("sam@example.org")],
        body: { contentType: "Text", content: "Thank you" },
        attachments: [
          { name: "notes.txt", contentBytes: bytes.toString("base64") },
        ],
      },
    });
  });

  test("uses reply-to in the original conversation, including inline files", async () => {
    const targets = [recipient("support@example.org")];
    const result = simulate(
      { from: message.from, replyTo: targets },
      accepted(),
    );
    await result.mail.send({ body: "Reply", replyTo: "m1", files: [small] });
    expect(result.steps()).toEqual([
      "GET /messages/m1",
      "POST /messages/m1/reply",
    ]);
    expect(result.body(1)).toMatchObject({
      message: {
        toRecipients: targets,
        attachments: [{ contentBytes: "aGk=" }],
      },
    });
  });

  test("saves reply drafts without sending, falling back to the sender", async () => {
    const result = simulate(
      { from: message.from, replyTo: [] },
      created,
      created,
      { id: "file" },
    );
    expect(
      await result.mail.draft({
        message: { body: "Reply", replyTo: "m1", files: [small] },
      }),
    ).toEqual(created);
    expect(result.steps()).toEqual([
      "GET /messages/m1",
      "POST /messages/m1/createReply",
      "PATCH /messages/d1",
      "POST /messages/d1/attachments",
    ]);
    expect(result.body(2)).toMatchObject({ toRecipients: [message.from] });
  });

  test("validates recipients, replies and file limits before posting", async () => {
    const result = simulate();
    for (const invalid of [
      { body: "" },
      { ...input, replyTo: "m1" },
      { ...input, to: ["sam@example.org\n"] },
      { ...input, files: Array.from({ length: 21 }, () => small) },
      { ...input, files: Array.from({ length: 9 }, () => large) },
    ])
      await expect(result.mail.send(invalid)).rejects.toBeInstanceOf(
        ClientError,
      );
    expect(result.calls).toHaveLength(0);
  });

  test("refuses non-drafts for deletion, replacement and sending", async () => {
    const result = simulate(message, message, message);
    await expect(result.mail.draft({ draftId: "m1" })).rejects.toThrow(
      "not a draft",
    );
    await expect(
      result.mail.draft({ draftId: "m1", message: input }),
    ).rejects.toThrow("not a draft");
    await expect(result.mail.send({ draftId: "m1" })).rejects.toThrow(
      "not a draft",
    );
    expect(result.calls.map((c) => c.method)).toEqual(["GET", "GET", "GET"]);
  });

  test("creates a replacement before deleting the verified original", async () => {
    const result = simulate(draft, created, draft, deleted());
    expect(await result.mail.draft({ draftId: "old", message: input })).toEqual(
      created,
    );
    expect(result.steps()).toEqual([
      "GET /messages/old",
      "POST /messages",
      "GET /messages/old",
      "DELETE /messages/old",
    ]);
    expect(result.calls[3]?.headers?.["If-Match"]).toBe('W/"v1"');
  });

  test("does not delete an original that stopped being a draft during replacement", async () => {
    const result = simulate(draft, created, message);
    await expect(
      result.mail.draft({ draftId: "old", message: input }),
    ).rejects.toThrow("Saved new draft d1");
    expect(result.calls).toHaveLength(3);
  });

  test("combined attachments over 2 MiB use a draft even for individual small files", async () => {
    const result = simulate(
      created,
      { id: "a" },
      { id: "b" },
      draft,
      accepted(),
    );
    const part = { ...small, data: new Uint8Array(1024 * 1024 + 1) };
    expect(await result.mail.send({ ...input, files: [part, part] })).toEqual({
      id: "d1",
      accepted: true,
    });
    expect(result.steps()).toEqual([
      "POST /messages",
      "POST /messages/d1/attachments",
      "POST /messages/d1/attachments",
      "GET /messages/d1",
      "POST /messages/d1/send",
    ]);
  });

  test("uploads sequential binary ranges to the session URL without bearer headers", async () => {
    const result = simulate(
      created,
      { uploadUrl },
      { nextExpectedRanges: ["2097152"] },
      new Response(null, { status: 201 }),
    );
    expect(await result.mail.draft({ message: largeSend })).toEqual(created);
    expect(result.steps()).toEqual([
      "POST /messages",
      "POST /messages/d1/attachments/createUploadSession",
      "PUT /upload",
      "PUT /upload",
    ]);
    expect(result.body(1)).toEqual({
      AttachmentItem: {
        attachmentType: "file",
        name: "report.bin",
        size: 3145728,
      },
    });
    expect(
      result.calls.slice(2).map((c) => ({
        url: c.url,
        headers: c.headers,
        upload: c.upload,
        bytes: c.body?.length,
      })),
    ).toEqual([
      {
        url: uploadUrl,
        headers: { "Content-Range": "bytes 0-2097151/3145728" },
        upload: true,
        bytes: 2097152,
      },
      {
        url: uploadUrl,
        headers: { "Content-Range": "bytes 2097152-3145727/3145728" },
        upload: true,
        bytes: 1048576,
      },
    ]);
  });

  test.each([
    "http://outlook.office.com",
    "https://outlook.office.com.example.org",
    "https://user@outlook.office.com",
    "https://outlook.office.com:8080",
  ])(
    "rejects upload origin %s and cleans up instead of sending",
    async (origin) => {
      const result = simulate(
        created,
        { uploadUrl: `${origin}/upload?ticket=synthetic` },
        draft,
        deleted(),
      );
      await expect(result.mail.send(largeSend)).rejects.toThrow(
        "unfinished draft was deleted",
      );
      expect(result.steps()).toEqual([
        "POST /messages",
        "POST /messages/d1/attachments/createUploadSession",
        "GET /messages/d1",
        "DELETE /messages/d1",
      ]);
    },
  );

  test("preserves a safe throttle error when an upload fails and cleans up the draft", async () => {
    const result = simulate(
      created,
      { uploadUrl, nextExpectedRanges: ["0-"] },
      new ClientError("Try again in 45 seconds.", undefined, 429),
      draft,
      deleted(),
    );
    await expect(result.mail.send(largeSend)).rejects.toMatchObject({
      status: 429,
      message:
        "Try again in 45 seconds. Nothing was sent. The unfinished draft was deleted.",
    });
    expect(result.steps().slice(2)).toEqual([
      "PUT /upload",
      "GET /messages/d1",
      "DELETE /messages/d1",
    ]);
  });

  test("refuses a missing chunk and includes the unfinished ID if cleanup fails", async () => {
    const result = simulate(
      created,
      { uploadUrl },
      { nextExpectedRanges: ["0"] },
      draft,
      new Error(uploadUrl),
    );
    await expect(result.mail.send(largeSend)).rejects.toThrow(
      /^Microsoft did not confirm the attachment upload\. Nothing was sent\. Could not confirm cleanup of unfinished draft d1\. Check it in Outlook\.$/u,
    );
    expect(result.steps().at(-1)).toBe("DELETE /messages/d1");
  });

  test("keeps the uploaded draft when send is uncertain without exposing transport errors", async () => {
    const result = simulate(
      created,
      { uploadUrl },
      { nextExpectedRanges: ["2097152"] },
      new Response(null, { status: 201 }),
      draft,
      new Error(uploadUrl),
    );
    await expect(result.mail.send(largeSend)).rejects.toThrow(
      /^Could not confirm sending draft d1\. Check Sent Items and Drafts before retrying\.$/u,
    );
    expect(result.steps().slice(4)).toEqual([
      "GET /messages/d1",
      "POST /messages/d1/send",
    ]);
  });
});
