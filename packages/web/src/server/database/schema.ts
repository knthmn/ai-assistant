import { defineRelations } from "drizzle-orm";

import { messageTable } from "./message.schema";

export const schema = {
  message: messageTable,
};

export const relations = defineRelations(schema, () => ({}));
