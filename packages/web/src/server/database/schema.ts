import { defineRelations } from "drizzle-orm";

import { attachmentTable } from "./attachment.schema";
import { passkeyTable, sessionTable, setupTokenTable } from "./auth.schema";
import { messageTable } from "./message.schema";

export const schema = {
  attachment: attachmentTable,
  message: messageTable,
  passkey: passkeyTable,
  session: sessionTable,
  setupToken: setupTokenTable,
};

export const relations = defineRelations(schema, () => ({}));
