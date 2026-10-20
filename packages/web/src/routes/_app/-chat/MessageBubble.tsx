import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import type { MessageDto } from "@/definitions/message.defn";

import { Markdown } from "./Markdown";
import type { PendingMessage } from "./usePendingMessages";

export function MessageBubble({ message }: { message: MessageDto }) {
  const { i18n } = useLingui();
  const time = new Intl.DateTimeFormat(i18n.locale, {
    timeStyle: "short",
  }).format(message.createdAt);

  if (message.author === "assistant") {
    return (
      <article className="flex flex-col gap-1">
        <span className="sr-only">
          <Trans>The assistant said:</Trans>
        </span>
        <Markdown id={message.id} text={message.text} />
        <time
          dateTime={message.createdAt.toISOString()}
          className="text-xs text-muted-foreground"
        >
          {time}
        </time>
      </article>
    );
  }

  return (
    <UserBubble text={message.text}>
      <time
        dateTime={message.createdAt.toISOString()}
        className="text-xs text-muted-foreground"
      >
        {time}
      </time>
    </UserBubble>
  );
}

export function PendingBubble({
  message,
  onRetry,
  onDiscard,
}: {
  message: PendingMessage;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const failed = message.state === "failed";

  return (
    <UserBubble text={message.text} className={failed ? "" : "opacity-60"}>
      <span className="flex items-center gap-2 text-xs">
        <span role="status" className="text-destructive">
          {failed && <Trans>Your message was not sent.</Trans>}
        </span>
        {failed ? (
          <>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              <Trans>Retry</Trans>
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={onDiscard}>
              <Trans>Discard</Trans>
            </Button>
          </>
        ) : (
          <span className="text-muted-foreground">
            <Trans>Sending…</Trans>
          </span>
        )}
      </span>
    </UserBubble>
  );
}

function UserBubble({
  text,
  className,
  children,
}: {
  text: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <article className="flex flex-col items-end gap-1">
      <span className="sr-only">
        <Trans>You said:</Trans>
      </span>
      <p
        className={cn(
          "max-w-[85%] rounded-2xl bg-primary px-3 py-2 break-words whitespace-pre-wrap text-primary-foreground",
          className,
        )}
      >
        {text}
      </p>
      {children}
    </article>
  );
}
