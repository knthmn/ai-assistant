import { Trans } from "@lingui/react/macro";

import type { ChatSummaryDto } from "@/definitions/message.defn";

export function ChatNavIndicator({
  summary,
}: {
  summary: ChatSummaryDto | undefined;
}) {
  if (summary?.unread !== true) return null;
  return (
    <span
      aria-hidden
      data-testid="chat-nav-unread"
      className="absolute -end-0.5 -top-0.5 size-2 rounded-full bg-primary ring-2 ring-sidebar"
    />
  );
}

export function ChatNavUnreadText({
  summary,
}: {
  summary: ChatSummaryDto | undefined;
}) {
  if (summary?.unread !== true) return null;
  return (
    <span className="sr-only">
      <Trans>, unread messages</Trans>
    </span>
  );
}
