import { useLingui as useLinguiContext } from "@lingui/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { CheckIcon, CopyIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { flushSync } from "react-dom";

import { Detail } from "@/components/layout/item";
import { StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import type { MessageDto } from "@/definitions/message.defn";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";
import { formatFileSize } from "@/lib/formatFileSize";

import {
  ChatDialog,
  ChatDialogBody,
  ChatDialogHeader,
  MessageExcerpt,
} from "./ChatDialog";
import { ThreadTitle } from "./ThreadTitle";

export function MessageInfoDialog({
  message,
  threads,
  returnFocus,
  onClose,
}: {
  message: MessageDto | undefined;
  threads: readonly ThreadSummaryDto[];
  returnFocus: () => HTMLElement | null;
  onClose: () => void;
}) {
  const [shown, setShown] = useState(message);
  if (message !== undefined && message !== shown) setShown(message);
  return (
    <ChatDialog
      open={message !== undefined}
      onClose={onClose}
      returnFocus={returnFocus}
    >
      {({ titleRef }) => (
        <>
          <ChatDialogHeader titleRef={titleRef}>
            <Trans>Message info</Trans>
          </ChatDialogHeader>
          {shown !== undefined && (
            <ChatDialogBody>
              <MessageExcerpt message={shown} />
              <MessageDetails message={shown} threads={threads} />
            </ChatDialogBody>
          )}
        </>
      )}
    </ChatDialog>
  );
}

function MessageDetails({
  message,
  threads,
}: {
  message: MessageDto;
  threads: readonly ThreadSummaryDto[];
}) {
  const { i18n } = useLinguiContext();
  const { t } = useLingui();
  const [copied, setCopied] = useState<"copied" | "failed">();
  const thread = threads.find((entry) => entry.id === message.threadId);
  const fileCount = message.files.length;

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
    <>
      <dl className="grid shrink-0 grid-cols-[6.5rem_minmax(0,1fr)] gap-x-4 gap-y-2.5">
        <Detail label={<Trans>Sent</Trans>}>
          <Moment at={message.createdAt} />
        </Detail>
        {message.editedAt !== null && (
          <Detail label={<Trans>Edited</Trans>}>
            <Moment at={message.editedAt} />
          </Detail>
        )}
        {message.author === "user" && (
          <Detail label={<Trans>Read</Trans>}>
            {message.readAt === null ? (
              <Trans>Not read yet</Trans>
            ) : (
              <Moment at={message.readAt} />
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
        <Detail label={<Trans>In</Trans>}>
          {message.threadId === null ? (
            <Trans>Main chat</Trans>
          ) : thread === undefined ? (
            <Trans>Other thread</Trans>
          ) : (
            <ThreadTitle title={thread.title} />
          )}
        </Detail>
        {fileCount > 0 && (
          <Detail
            label={
              fileCount === 1 ? (
                <Trans>File</Trans>
              ) : (
                <Trans>Files ({fileCount})</Trans>
              )
            }
          >
            <ul className="flex flex-col gap-1">
              {message.files.map((file) => (
                <li key={file.id} className="wrap-anywhere">
                  {file.name}{" "}
                  <span className="whitespace-nowrap text-muted-foreground">
                    {formatFileSize(file.size, i18n.locale)}
                  </span>
                </li>
              ))}
            </ul>
          </Detail>
        )}
        <Detail label={<Trans>Message ID</Trans>}>
          <span className="-my-1.5 flex items-center gap-1 pointer-coarse:-my-2.5">
            <code className="min-w-0 flex-1 font-mono text-xs/5 break-all select-all">
              {message.id}
            </code>
            <Button
              type="button"
              variant="ghost"
              size="icon-adaptive"
              aria-label={t`Copy message ID`}
              onClick={() => void copyId()}
            >
              {copied === "copied" ? (
                <CheckIcon aria-hidden />
              ) : (
                <CopyIcon aria-hidden />
              )}
            </Button>
          </span>
        </Detail>
      </dl>
      <CopyResult copied={copied} />
    </>
  );
}

function CopyResult({ copied }: { copied: "copied" | "failed" | undefined }) {
  if (copied === "failed") {
    return (
      <StatusMessage tone="error">
        <Trans>Could not copy the ID. Select it and copy it.</Trans>
      </StatusMessage>
    );
  }
  return (
    <p role="status" className="sr-only">
      {copied === "copied" && <Trans>Message ID copied.</Trans>}
    </p>
  );
}

function Moment({ at }: { at: Date }): ReactNode {
  const { i18n } = useLinguiContext();
  return (
    <time dateTime={at.toISOString()}>
      {new Intl.DateTimeFormat(i18n.locale, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(at)}
    </time>
  );
}
