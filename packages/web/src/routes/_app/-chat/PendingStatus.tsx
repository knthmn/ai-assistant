import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { CircleAlertIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { FILE_MAX_BYTES } from "@/definitions/attachment.defn";

import type { PendingMessage } from "./usePendingMessages";

export function CopyText({ text }: { text: string }) {
  const { t } = useLingui();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="text-primary pointer-coarse:h-11"
      onClick={() => {
        if (!navigator.clipboard) {
          toast.error(t`Could not copy the text.`);
          return;
        }
        void navigator.clipboard.writeText(text).then(
          () => toast.success(t`Text copied.`),
          () => toast.error(t`Could not copy the text.`),
        );
      }}
    >
      <Trans>Copy text</Trans>
    </Button>
  );
}

function Failure({
  message,
  missing,
}: {
  message: PendingMessage;
  missing: boolean;
}) {
  const { t } = useLingui();
  if (message.checkFailed === true)
    return t`Could not check whether this was sent. Check your connection and try again.`;
  if (missing) return t`Not sent. This thread no longer exists.`;
  if (message.reason === "offline") return t`Not sent. You are offline.`;
  if (message.reason === "reply")
    return t`Not sent. The message you replied to no longer exists. Edit it to send it without the reply.`;
  if (message.reason === "size") {
    const maxSize = `${String(FILE_MAX_BYTES / 1024 / 1024)} MB`;
    return t`Not sent. A file is larger than ${maxSize}. Edit the message to remove it.`;
  }
  return t`Could not confirm that this was sent. Retry never sends it twice.`;
}

export function PendingStatus({
  message,
  missing,
  onRetry,
  onEdit,
  onDiscard,
}: {
  message: PendingMessage;
  missing: boolean;
  onRetry: () => void;
  onEdit: () => void;
  onDiscard: () => void;
}) {
  const failed = message.state === "failed";
  const discarded = message.state === "discarded";
  const retryable =
    !missing && message.reason !== "reply" && message.reason !== "size";
  return (
    <div className="flex flex-col items-end text-sm">
      <span
        role="status"
        className={cn(
          "flex items-start gap-1.5",
          failed ? "text-destructive" : "text-xs text-muted-foreground",
        )}
      >
        {failed ? (
          <>
            <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
            <Failure message={message} missing={missing} />
          </>
        ) : discarded ? (
          <Trans>Message discarded.</Trans>
        ) : message.state === "checking" ? (
          <Trans>Checking delivery…</Trans>
        ) : (
          <Trans>Sending…</Trans>
        )}
      </span>
      {(failed || discarded) && (
        <div className="-me-2.5 flex flex-wrap justify-end">
          {failed && retryable && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-primary pointer-coarse:h-11"
              onClick={onRetry}
            >
              <Trans>Retry</Trans>
            </Button>
          )}
          {failed && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-primary pointer-coarse:h-11"
              onClick={onEdit}
            >
              {missing ? <Trans>Move to Main chat</Trans> : <Trans>Edit</Trans>}
            </Button>
          )}
          {failed && missing && message.text !== "" && (
            <CopyText text={message.text} />
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn("pointer-coarse:h-11", discarded && "text-primary")}
            onClick={onDiscard}
          >
            {discarded ? <Trans>Undo</Trans> : <Trans>Discard</Trans>}
          </Button>
        </div>
      )}
    </div>
  );
}
