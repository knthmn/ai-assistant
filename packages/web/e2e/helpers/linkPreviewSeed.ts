import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import sharp from "sharp";

import { getPaths } from "../../src/server/paths.ts";
import { DATA_DIR_FILE } from "../serverEnv.ts";

export async function seedLinkPreview(
  url: string,
  preview: { title: string; description: string; siteName: string },
): Promise<string> {
  const paths = getPaths(readFileSync(DATA_DIR_FILE, "utf8"));
  const database = new DatabaseSync(paths.appDatabaseFile);
  try {
    const row = database
      .prepare("select id from link_preview where url = ?")
      .get(url) as { id: string } | undefined;
    if (row === undefined) throw new Error(`No link preview for ${url}`);
    await writeFile(
      join(paths.linkPreviews, `${row.id}.webp`),
      await sharp({
        create: {
          width: 1200,
          height: 630,
          channels: 3,
          background: "#2060a0",
        },
      })
        .webp()
        .toBuffer(),
    );
    database
      .prepare(
        `update link_preview set status = 'ready', title = ?, description = ?, site_name = ?, image_width = 1200, image_height = 630, attempts = 1, fetched_at = ? where id = ?`,
      )
      .run(
        preview.title,
        preview.description,
        preview.siteName,
        Date.now(),
        row.id,
      );
    return row.id;
  } finally {
    database.close();
  }
}
