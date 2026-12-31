import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { getI18n } from "@/lib/lingui";

export function chatTitle(
  search: { browser?: true | undefined },
  title: MessageDescriptor,
): string {
  return getI18n()._(
    search.browser === true ? msg`Browser · AI Assistant` : title,
  );
}
