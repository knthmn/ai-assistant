import { rm } from "node:fs/promises";

// @vitest-environment node
import sharp from "sharp";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { useTestDependencies } from "@/server/testUtils";
import {
  contentDisposition,
  downloadResponse,
  parseRange,
  thumbnailResponse,
} from "@/server/uploads/downloadResponse";

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0,
]);

async function* chunks(bytes: Uint8Array) {
  await Promise.resolve();
  yield bytes;
}

function withHeaders(
  base: HeadersInit,
  extra: Record<string, string> = {},
): Headers {
  const headers = new Headers(base);
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  return headers;
}

describe("downloadResponse", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();

  beforeEach(() => {
    vi.spyOn(getContainer().cradle.logger, "warn").mockImplementation(
      () => undefined,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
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
    options: {
      signedIn?: boolean;
      method?: string;
      query?: string;
      headers?: Record<string, string>;
    } = {},
  ) {
    return downloadResponse({
      request: new Request(
        `https://test.local/api/files/${attachmentId}${options.query ?? ""}`,
        {
          method: options.method ?? "GET",
          headers: withHeaders(
            options.signedIn === false ? {} : signedInHeaders(),
            options.headers,
          ),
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

  it.each([
    ["song.mp3", "audio/mpeg"],
    ["clip.mp4", "video/mp4"],
    ["clip.webm", "video/webm"],
    ["voice.ogg", "audio/ogg"],
  ])("plays %s inline with its type", async (name, type) => {
    const file = await store(name, new TextEncoder().encode("media"), type);

    const response = await download(file.id);

    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": type,
      "content-disposition": `inline; filename="${name}"; filename*=UTF-8''${name}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "accept-ranges": "bytes",
    });
  });

  it.each([
    ["clip.mov", "video/quicktime"],
    ["song.flac", "audio/flac"],
    ["doc.pdf", "application/pdf"],
  ])("keeps %s outside the allow-list as a download", async (name, type) => {
    const file = await store(name, new TextEncoder().encode("data"), type);

    const response = await download(file.id);

    expect(response.headers.get("content-type")).toBe(
      "application/octet-stream",
    );
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; /,
    );
  });

  it("sends inline media as an attachment with its type for download=1", async () => {
    const file = await store(
      "clip.mp4",
      new TextEncoder().encode("media"),
      "video/mp4",
    );

    const response = await download(file.id, { query: "?download=1" });

    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; /,
    );
  });

  it.each([
    ["bytes=1-3", "1-3", "ell"],
    ["bytes=2-", "2-4", "llo"],
    ["bytes=-2", "3-4", "lo"],
    ["bytes=0-99", "0-4", "hello"],
    ["bytes=-99", "0-4", "hello"],
  ])("answers the range %s with 206", async (range, served, body) => {
    const file = await store("a.txt", new TextEncoder().encode("hello"));

    const response = await download(file.id, { headers: { Range: range } });

    expect(response.status).toBe(206);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-range": `bytes ${served}/5`,
      "content-length": String(body.length),
      "accept-ranges": "bytes",
      "x-content-type-options": "nosniff",
    });
    await expect(response.text()).resolves.toBe(body);
  });

  it.each(["bytes=5-", "bytes=9-12", "bytes=-0"])(
    "answers the unsatisfiable range %s with 416",
    async (range) => {
      const file = await store("a.txt", new TextEncoder().encode("hello"));

      const response = await download(file.id, { headers: { Range: range } });

      expect(response.status).toBe(416);
      expect(response.headers.get("content-range")).toBe("bytes */5");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      await expect(response.text()).resolves.toBe("");
    },
  );

  it.each(["bytes=3-1", "items=0-1", "bytes=0-1,3-4", "bytes=-", "bytes=x-"])(
    "ignores the invalid range %s",
    async (range) => {
      const file = await store("a.txt", new TextEncoder().encode("hello"));

      const response = await download(file.id, { headers: { Range: range } });

      expect(response.status).toBe(200);
      expect(response.headers.get("content-range")).toBeNull();
      await expect(response.text()).resolves.toBe("hello");
    },
  );

  it("ignores the range when If-Range is set", async () => {
    const file = await store("a.txt", new TextEncoder().encode("hello"));

    const response = await download(file.id, {
      headers: { Range: "bytes=1-2", "If-Range": '"tag"' },
    });

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("hello");
  });

  it("answers a HEAD range without a body", async () => {
    const file = await store("a.txt", new TextEncoder().encode("hello"));

    const response = await download(file.id, {
      method: "HEAD",
      headers: { Range: "bytes=1-2" },
    });

    expect(response.status).toBe(206);
    expect(response.headers.get("content-length")).toBe("2");
    expect(response.body).toBeNull();
  });

  it("answers any range of an empty file with 416", async () => {
    const file = await store("empty.txt", new Uint8Array());

    const response = await download(file.id, {
      headers: { Range: "bytes=0-" },
    });

    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe("bytes */0");
  });

  it("answers HEAD without a body", async () => {
    const file = await store("a.txt", new TextEncoder().encode("hello"));

    const response = await download(file.id, { method: "HEAD" });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe("5");
    expect(response.body).toBeNull();
  });
});

describe("thumbnailResponse", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();

  beforeEach(() => {
    vi.spyOn(getContainer().cradle.logger, "warn").mockImplementation(
      () => undefined,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    nukeAppState();
  });

  async function store(name: string, bytes: Uint8Array) {
    const { upload, message } = getContainer().cradle;
    const files = (
      await upload.stage([{ name, chunks: chunks(bytes) }])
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

  function thumbnail(
    attachmentId: string,
    options: { signedIn?: boolean; method?: string } = {},
  ) {
    return thumbnailResponse({
      request: new Request(
        `https://test.local/api/files/${attachmentId}/thumbnail`,
        {
          method: options.method ?? "GET",
          headers: options.signedIn === false ? {} : signedInHeaders(),
        },
      ),
      cradle: getContainer().cradle,
      attachmentId,
    });
  }

  const photo = () =>
    sharp({
      create: { width: 1000, height: 500, channels: 3, background: "#208040" },
    })
      .jpeg()
      .toBuffer();

  it("needs a session", async () => {
    const file = await store("photo.jpg", await photo());

    expect((await thumbnail(file.id, { signedIn: false })).status).toBe(401);
  });

  it("sends the WebP thumbnail with a long private cache", async () => {
    const file = await store("photo.jpg", await photo());

    const response = await thumbnail(file.id);

    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "image/webp",
      "content-disposition": `inline; filename="photo.webp"; filename*=UTF-8''photo.webp`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, max-age=31536000, immutable",
    });
    const meta = await sharp(
      Buffer.from(await response.arrayBuffer()),
    ).metadata();
    expect(meta).toMatchObject({ format: "webp", width: 640, height: 320 });
  });

  it("sends the original when the image does not decode", async () => {
    const file = await store("broken.png", PNG);

    const response = await thumbnail(file.id);

    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "image/png",
      "content-disposition": `inline; filename="broken.png"; filename*=UTF-8''broken.png`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=3600",
    });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
  });

  it("answers 404 for a file that is not an image", async () => {
    const file = await store("a.txt", new TextEncoder().encode("hi"));

    expect((await thumbnail(file.id)).status).toBe(404);
  });

  it("answers HEAD without a body", async () => {
    const file = await store("photo.jpg", await photo());

    const response = await thumbnail(file.id, { method: "HEAD" });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.body).toBeNull();
  });
});

describe("parseRange", () => {
  it.each([
    [null, 10, undefined],
    ["bytes=0-0", 10, { start: 0, end: 0 }],
    [" bytes=4-6 ", 10, { start: 4, end: 6 }],
    ["bytes=9-", 10, { start: 9, end: 9 }],
    ["bytes=-10", 10, { start: 0, end: 9 }],
    ["bytes=10-", 10, "unsatisfiable"],
    ["bytes=-1", 0, "unsatisfiable"],
    ["bytes=99999999999999999999-", 10, undefined],
    ["bytes=1-2, 4-5", 10, undefined],
  ] as const)("parses %s for size %i", (header, size, expected) => {
    expect(parseRange(header, size)).toEqual(expected);
  });
});

describe("contentDisposition", () => {
  it("encodes a name with special characters", () => {
    expect(contentDisposition("attachment", `Bericht "Ä" 100%.pdf`)).toBe(
      `attachment; filename="Bericht ___ 100_.pdf"; filename*=UTF-8''Bericht%20%22%C3%84%22%20100%25.pdf`,
    );
  });
});
