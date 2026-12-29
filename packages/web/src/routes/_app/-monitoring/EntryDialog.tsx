import { Trans, useLingui } from "@lingui/react/macro";
import { CopyIcon, XIcon } from "lucide-react";
import { useRef } from "react";
import { toast } from "sonner";

import { Markdown } from "@/components/Markdown";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ActivityDto } from "@/definitions/activity.defn";
import { useFullTime } from "@/lib/useFullTime";

import { EntryThread, LevelLabel } from "./ActivityEntries";

export function EntryDialog({
  entry,
  open,
  onClose,
  returnFocus,
}: {
  entry: ActivityDto;
  open: boolean;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useLingui();
  const fullTime = useFullTime();
  const heading = useRef<HTMLHeadingElement>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        initialFocus={heading}
        finalFocus={returnFocus}
        showCloseButton={false}
        className="flex max-h-[calc(100dvh-1rem)] flex-col gap-0 overflow-hidden p-0 max-sm:max-w-[calc(100%-1rem)] sm:max-w-2xl"
      >
        <div className="flex shrink-0 items-center gap-2.5 border-b py-1.5 ps-5 pe-2">
          <DialogTitle
            ref={heading}
            tabIndex={-1}
            className="min-w-0 flex-1 text-base/6 font-semibold outline-none"
          >
            <Trans>Activity entry</Trans>
          </DialogTitle>
          <DialogClose
            render={
              <Button
                variant="ghost"
                size="icon-adaptive"
                aria-label={t`Close`}
              />
            }
          >
            <XIcon aria-hidden />
          </DialogClose>
        </div>
        <section
          aria-label={t`Entry text`}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5 focus-ring outline-none focus-visible:ring-inset"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
            <LevelLabel level={entry.level} />
            <time dateTime={entry.createdAt.toISOString()}>
              {fullTime(entry.createdAt)}
            </time>
            <EntryThread entry={entry} link />
          </div>
          <Markdown
            id={`activity-${entry.id}`}
            text={entry.text}
            headingOffset={2}
            relativeLinks="text"
            className="wrap-anywhere"
          />
        </section>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t px-5 py-3">
          <Button
            type="button"
            variant="ghost"
            className="-ms-2.5 pointer-coarse:h-11"
            onClick={() => {
              void navigator.clipboard.writeText(entry.text).then(
                () => {
                  toast.success(t`Entry copied.`);
                },
                () => {
                  toast.error(t`Could not copy the entry.`);
                },
              );
            }}
          >
            <CopyIcon aria-hidden />
            <Trans>Copy text</Trans>
          </Button>
          <DialogClose
            render={
              <Button variant="outline" className="pointer-coarse:h-11" />
            }
          >
            <Trans>Close</Trans>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
