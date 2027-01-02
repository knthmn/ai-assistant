import { inArray, or, sql, type SQLWrapper } from "drizzle-orm";

import type { Drizzle } from "@/server/database/database";
import {
  messageChangeTable,
  messageTable,
} from "@/server/database/message.schema";

type Transaction = Parameters<Parameters<Drizzle["transaction"]>[0]>[0];

export function logMessageChanges(
  tx: Transaction,
  messageIds: string[] | SQLWrapper,
): void {
  const changed = tx
    .select({ id: messageTable.id })
    .from(messageTable)
    .where(
      or(
        inArray(messageTable.id, messageIds),
        inArray(messageTable.replyToId, messageIds),
      ),
    )
    .orderBy(messageTable.id);
  tx.delete(messageChangeTable)
    .where(inArray(messageChangeTable.messageId, changed))
    .run();
  tx.run(
    sql`insert into ${messageChangeTable} (${sql.identifier(messageChangeTable.messageId.name)}) select id from ${changed}`,
  );
}
