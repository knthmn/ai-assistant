import { rm } from "node:fs/promises";

// @vitest-environment node
import { afterEach, describe, expect, it } from "vite-plus/test";

import { useTestDependencies } from "@/server/testUtils";
import {
  contentDisposition,
  downloadResponse,
} from "@/server/uploads/downloadResponse";

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0,
]);

async function* chunks(bytes: Uint8Array) {
  await Promise.resolve();
  yield bytes;
}

describe("downloadResponse", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  async function store(name: string, bytes: Uint8Array, type?: string) {
    const { upload, message } = getContainer().cradle;
    const files = (
      await upload.stage([{ name, type, chunks: chunks(bytes) }])
    )._unsafeUnwrap();
    const [file] = message.append({
      author: "user",
      level: "normal",
      text: "",
      files,
    }).files;
    if (file === undefined) throw new Error("not stored");
    return file;
  }

  function download(
    attachmentId: string,
    options: { signedIn?: boolean; method?: string; query?: string } = {},
  ) {
    return downloadResponse({
      request: new Request(
        `https://test.local/api/files/${attachmentId}${options.query ?? ""}`,
        {
          method: options.method ?? "GET",
          headers: options.signedIn === false ? {} : signedInHeaders(),
        },
      ),
      cradle: getContainer().cradle,
      attachmentId,
    });
  }

  it("needs a session", async () => {
    const file = await store("a.txt", new TextEncoder().encode("hi"));

    const response = await download(file.id, { signedIn: false });

    expect(response.status).toBe(401);
  });

  it.each(["0193a8f5-0000-7000-8000-000000000000", "not-a-uuid"])(
    "answers 404 for the unknown id %s",
    async (id) => {
      expect((await download(id)).status).toBe(404);
    },
  );

  it("answers 404 when the file is gone from disk", async () => {
    const file = await store("a.txt", new TextEncoder().encode("hi"));
    await rm(getContainer().cradle.upload.filePath(file));

    expect((await download(file.id)).status).toBe(404);
  });

  it("shows an image inline", async () => {
    const file = await store("photo.png", PNG);

    const response = await download(file.id.toUpperCase());

    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "image/png",
      "content-disposition": `inline; filename="photo.png"; filename*=UTF-8''photo.png`,
      "content-length": String(PNG.byteLength),
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "no-store",
    });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
  });

  it.each([
    ["page.html", "<script>alert(1)</script>", "text/html"],
    ["drawing.svg", "<svg onload='alert(1)'/>", "image/svg+xml"],
  ])("downloads %s as an attachment", async (name, content, type) => {
    const file = await store(name, new TextEncoder().encode(content), type);

    const response = await download(file.id);

    expect(response.headers.get("content-type")).toBe(
      "application/octet-stream",
    );
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; /,
    );
    await expect(response.text()).resolves.toBe(content);
  });

  it("sends an image as an attachment with its type for download=1", async () => {
    const file = await store("photo.png", PNG);

    const response = await download(file.id, { query: "?download=1" });

    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "image/png",
      "content-disposition": `attachment; filename="photo.png"; filename*=UTF-8''photo.png`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
  });

  it("keeps other files as octet-stream attachments for download=1", async () => {
    const file = await store("a.txt", new TextEncoder().encode("hi"));

    const response = await download(file.id, { query: "?download=1" });

    expect(response.headers.get("content-type")).toBe(
      "application/octet-stream",
    );
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; /,
    );
  });

  it("answers HEAD without a body", async () => {
    const file = await store("a.txt", new TextEncoder().encode("hello"));

    const response = await download(file.id, { method: "HEAD" });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe("5");
    expect(response.body).toBeNull();
  });
});

describe("contentDisposition", () => {
  it("encodes a name with special characters", () => {
    expect(contentDisposition("attachment", `Bericht "Ä" 100%.pdf`)).toBe(
      `attachment; filename="Bericht ___ 100_.pdf"; filename*=UTF-8''Bericht%20%22%C3%84%22%20100%25.pdf`,
    );
  });
});
