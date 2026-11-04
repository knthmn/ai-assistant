// @vitest-environment node

import { v7 } from "uuid";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { attachmentKind, attachmentKinds } from "@/definitions/attachment.defn";
import { attachmentTable } from "@/server/database/attachment.schema";
import { useTestDependencies } from "@/server/testUtils";

const MEDIA_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "image/heic",
  "video/mp4",
  "video/x-matroska",
  "audio/mpeg",
  "audio/ogg",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/html",
  "application/json",
  "application/x-ndjson",
  "application/xml",
  "application/yaml",
  "application/toml",
  "application/javascript",
  "application/typescript",
  "application/sql",
  "application/x-sh",
  "application/zip",
  "application/octet-stream",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "font/woff2",
];

describe("MediaService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  it("filters kinds in SQL the same way as attachmentKind", () => {
    const { database, message, media } = getContainer().cradle;
    const stored = message.append({
      author: "user",
      level: "normal",
      text: "Files",
    });
    database
      .insert(attachmentTable)
      .values(
        MEDIA_TYPES.map((mediaType, position) => ({
          id: v7(),
          messageId: stored.id,
          position,
          name: `file-${String(position)}`,
          mediaType,
          size: 1,
        })),
      )
      .run();

    const bySql = Object.fromEntries(
      attachmentKinds.map((kind) => [
        kind,
        media
          .list({ scope: "all", kinds: [kind], limit: 100 })
          ._unsafeUnwrap()
          .items.map((item) => item.mediaType),
      ]),
    );
    const byFunction = Object.fromEntries(
      attachmentKinds.map((kind) => [
        kind,
        MEDIA_TYPES.filter((mediaType) => attachmentKind(mediaType) === kind),
      ]),
    );

    expect(bySql).toEqual(byFunction);
    expect(byFunction).toMatchObject({
      image: ["image/png", "image/jpeg", "image/gif", "image/webp"],
      pdf: ["application/pdf"],
    });
  });
});
