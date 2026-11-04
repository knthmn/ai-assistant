import type { I18n } from "@lingui/core";

import type { ReceivedShare } from "@/lib/nativeApp";

import { appendToDraft, MAIN_CHAT } from "./chatSession";
import { addAttachments } from "./useAttachments";

export function addSharedContent(i18n: I18n, share: ReceivedShare) {
  const text = share.text.trim();
  if (text !== "") appendToDraft(MAIN_CHAT, text);
  addAttachments(i18n, MAIN_CHAT, share.files, share);
}
