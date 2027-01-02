import { defineRelations } from "drizzle-orm";

import { activityTable } from "./activity.schema";
import { attachmentTable } from "./attachment.schema";
import { passkeyTable, sessionTable, setupTokenTable } from "./auth.schema";
import { chatMainTable } from "./chatMain.schema";
import { chatThreadTable } from "./chatThread.schema";
import { linkPreviewTable } from "./linkPreview.schema";
import { memoryTable } from "./memory.schema";
import { messageChangeTable, messageTable } from "./message.schema";
import {
  messageLinkBackfillTable,
  messageLinkTable,
} from "./messageLink.schema";
import {
  oauthAccountTable,
  oauthFlowTable,
  oauthIntegrationTable,
} from "./oauth.schema";
import { pushDeviceTable } from "./push.schema";
import { secretTable, retiredSecretKeyTable } from "./secret.schema";
import { timerTable } from "./timer.schema";
import {
  outlookSubscriptionTable,
  notionSubscriptionTable,
  watchAppearanceTable,
  watchEventTable,
  watchSourceTable,
  watchTable,
} from "./watch.schema";
import { webhookRequestTable, webhookTable } from "./webhook.schema";

export const schema = {
  activity: activityTable,
  attachment: attachmentTable,
  chatMain: chatMainTable,
  chatThread: chatThreadTable,
  linkPreview: linkPreviewTable,
  memory: memoryTable,
  message: messageTable,
  messageChange: messageChangeTable,
  messageLink: messageLinkTable,
  messageLinkBackfill: messageLinkBackfillTable,
  oauthAccount: oauthAccountTable,
  oauthFlow: oauthFlowTable,
  oauthIntegration: oauthIntegrationTable,
  passkey: passkeyTable,
  pushDevice: pushDeviceTable,
  secret: secretTable,
  retiredSecretKey: retiredSecretKeyTable,
  session: sessionTable,
  setupToken: setupTokenTable,
  timer: timerTable,
  notionSubscription: notionSubscriptionTable,
  watch: watchTable,
  outlookSubscription: outlookSubscriptionTable,
  watchAppearance: watchAppearanceTable,
  watchEvent: watchEventTable,
  watchSource: watchSourceTable,
  webhook: webhookTable,
  webhookRequest: webhookRequestTable,
};

export const relations = defineRelations(schema, () => ({}));
