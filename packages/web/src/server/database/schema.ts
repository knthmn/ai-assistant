import { defineRelations } from "drizzle-orm";

import { attachmentTable } from "./attachment.schema";
import { passkeyTable, sessionTable, setupTokenTable } from "./auth.schema";
import { memoryTable } from "./memory.schema";
import { messageTable } from "./message.schema";
import { secretTable } from "./secret.schema";

export const schema = {
  attachment: attachmentTable,
  memory: memoryTable,
  message: messageTable,
  passkey: passkeyTable,
  secret: secretTable,
  session: sessionTable,
  setupToken: setupTokenTable,
};

export const relations = defineRelations(schema, () => ({}));
