import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  snakeCase,
  text,
} from "drizzle-orm/sqlite-core";

import { linkPreviewStatuses } from "../../definitions/linkPreview.defn";

export const linkPreviewTable = snakeCase.table(
  "link_preview",
  {
    id: text().primaryKey(),
    url: text().notNull().unique(),
    status: text({ enum: linkPreviewStatuses }).notNull(),
    title: text().notNull(),
    description: text().notNull(),
    siteName: text().notNull(),
    imageWidth: integer(),
    imageHeight: integer(),
    attempts: integer().notNull(),
    fetchedAt: integer({ mode: "timestamp_ms" }),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    index("link_preview_status_fetched_at").on(table.status, table.fetchedAt),
    check(
      "link_preview_status",
      sql`${table.status} in (${sql.raw(linkPreviewStatuses.map((status) => `'${status}'`).join(", "))})`,
    ),
  ],
);
