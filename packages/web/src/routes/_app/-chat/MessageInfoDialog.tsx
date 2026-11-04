import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { type RefObject, useId, useState } from "react";
import { flushSync } from "react-dom";

import { CopyableValue } from "@/components/layout/copyable-value";
import { Detail, DetailList } from "@/components/layout/item";
import { StatusMessage } from "@/components/layout/status";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { MessageDto } from "@/definitions/message.defn";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";
import { formatFileSize } from "@/lib/formatFileSize";

import { ThreadTitle } from "./ThreadTitle";

export function MessageInfoDialog({
  message,
  threads,
  finalFocus,
  onClose,
}: {
  message: MessageDto | undefined;
  threads: readonly ThreadSummaryDto[];
  finalFocus: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={message !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>
            <Trans>Message info</Trans>
          </DialogTitle>
        </DialogHeader>
        {message !== undefined && (
          <MessageDetails
            key={message.id}
            message={message}
            threads={threads}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MessageDetails({
  message,
  threads,
}: {
  message: MessageDto;
  threads: readonly ThreadSummaryDto[];
}) {
  const { i18n } = useLingui();
  const idLabel = useId();
  const [copied, setCopied] = useState<"copied" | "failed">();
  const format = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const thread =
    message.threadId === null
      ? undefined
      : threads.find((entry) => entry.id === message.threadId);

  async function copyId() {
    flushSync(() => {
      setCopied(undefined);
    });
    try {
      await navigator.clipboard.writeText(message.id);
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <DetailList>
        <Detail label={<Trans>Sender</Trans>}>
          {message.author === "user" ? (
            <Trans>You</Trans>
          ) : (
            <Trans>Assistant</Trans>
          )}
        </Detail>
        <Detail label={<Trans>Sent</Trans>}>
          <time dateTime={message.createdAt.toISOString()}>
            {format.format(message.createdAt)}
          </time>
        </Detail>
        {message.editedAt !== null && (
          <Detail label={<Trans>Edited</Trans>}>
            <time dateTime={message.editedAt.toISOString()}>
              {format.format(message.editedAt)}
            </time>
          </Detail>
        )}
        {message.author === "user" && (
          <Detail label={<Trans>Read</Trans>}>
            {message.readAt === null ? (
              <Trans>Not read yet</Trans>
            ) : (
              <time dateTime={message.readAt.toISOString()}>
                {format.format(message.readAt)}
              </time>
            )}
          </Detail>
        )}
        <Detail label={<Trans>Level</Trans>}>
          {message.level === "attention" ? (
            <Trans>Attention</Trans>
          ) : (
            <Trans>Normal</Trans>
          )}
        </Detail>
        <Detail label={<Trans>Thread</Trans>}>
          {message.threadId === null ? (
            <Trans>Main chat</Trans>
          ) : thread === undefined ? (
            <Trans>Other thread</Trans>
          ) : (
            <ThreadTitle title={thread.title} />
          )}
        </Detail>
        <Detail label={<Trans>Attachments</Trans>}>
          {message.files.length === 0 ? (
            <Trans>None</Trans>
          ) : (
            <ul>
              {message.files.map((file) => (
                <li key={file.id}>
                  {file.name} ({formatFileSize(file.size, i18n.locale)})
                </li>
              ))}
            </ul>
          )}
        </Detail>
      </DetailList>
      <div className="flex flex-col gap-2">
        <p id={idLabel} className="text-sm text-muted-foreground">
          <Trans>Message ID</Trans>
        </p>
        <CopyableValue
          value={message.id}
          copyLabel={<Trans>Copy ID</Trans>}
          describedBy={idLabel}
          onCopy={() => void copyId()}
        />
        <StatusMessage tone={copied === "failed" ? "error" : "muted"}>
          {copied === "copied" ? (
            <Trans>Message ID copied.</Trans>
          ) : copied === "failed" ? (
            <Trans>Could not copy the ID. Select it and copy it.</Trans>
          ) : null}
        </StatusMessage>
      </div>
    </div>
  );
}
