import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";

import { Detail, DetailList } from "@/components/layout/item";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { MediaItemDto } from "@/definitions/media.defn";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";
import { formatFileSize } from "@/lib/formatFileSize";

import { ThreadTitle } from "./ThreadTitle";

export function MediaInfoDialog({
  file,
  open,
  threads,
  onClose,
}: {
  file: MediaItemDto | undefined;
  open: boolean;
  threads: readonly ThreadSummaryDto[];
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open && file !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere] max-md:[&_[data-slot=dialog-close]]:size-11 pointer-coarse:[&_[data-slot=dialog-close]]:size-11">
        <DialogHeader>
          <DialogTitle>
            <Trans>File info</Trans>
          </DialogTitle>
        </DialogHeader>
        {file !== undefined && <FileDetails file={file} threads={threads} />}
      </DialogContent>
    </Dialog>
  );
}

function FileDetails({
  file,
  threads,
}: {
  file: MediaItemDto;
  threads: readonly ThreadSummaryDto[];
}) {
  const { i18n } = useLingui();
  const thread =
    file.threadId === null
      ? undefined
      : threads.find((entry) => entry.id === file.threadId);
  return (
    <DetailList>
      <Detail label={<Trans>Name</Trans>}>{file.name}</Detail>
      <Detail label={<Trans>Size</Trans>}>
        {formatFileSize(file.size, i18n.locale)}
      </Detail>
      <Detail label={<Trans>Type</Trans>}>{file.mediaType}</Detail>
      <Detail label={<Trans>Sent</Trans>}>
        <time dateTime={file.createdAt.toISOString()}>
          {new Intl.DateTimeFormat(i18n.locale, {
            dateStyle: "medium",
            timeStyle: "short",
          }).format(file.createdAt)}
        </time>
      </Detail>
      <Detail label={<Trans>Sender</Trans>}>
        {file.author === "user" ? <Trans>You</Trans> : <Trans>Assistant</Trans>}
      </Detail>
      <Detail label={<Trans>Thread</Trans>}>
        {file.threadId === null ? (
          <Trans>Main chat</Trans>
        ) : thread === undefined ? (
          <Trans>Other thread</Trans>
        ) : (
          <ThreadTitle title={thread.title} />
        )}
      </Detail>
    </DetailList>
  );
}
