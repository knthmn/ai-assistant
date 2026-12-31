import { and, eq, inArray, isNull } from "drizzle-orm";

import { notionWatchEvents } from "@/definitions/watch.defn";
import type { Drizzle } from "@/server/database/database";
import {
  notionSubscriptionTable,
  watchEventTable,
  watchTable,
} from "@/server/database/watch.schema";

export function subscription(database: Drizzle, id: string) {
  return database
    .select()
    .from(notionSubscriptionTable)
    .where(eq(notionSubscriptionTable.integrationId, id))
    .get();
}

export function dropPending(database: Drizzle, watchId: string) {
  database
    .delete(watchEventTable)
    .where(
      and(
        eq(watchEventTable.watchId, watchId),
        isNull(watchEventTable.deliveredAt),
      ),
    )
    .run();
}

export function restartNotionWatches(database: Drizzle, integrationId: string) {
  const affected = database
    .update(watchTable)
    .set({ startPosition: String(Date.now()) })
    .where(
      and(
        eq(watchTable.integrationId, integrationId),
        inArray(watchTable.event, notionWatchEvents),
      ),
    )
    .returning({ id: watchTable.id })
    .all();
  for (const watch of affected) dropPending(database, watch.id);
}
