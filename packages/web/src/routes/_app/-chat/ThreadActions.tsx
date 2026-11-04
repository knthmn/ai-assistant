import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { ArchiveIcon, ArchiveRestoreIcon, EllipsisIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";
import { client } from "@/lib/orpc";

import { MediaMenuItem } from "./MediaMenuItem";

export function ThreadActions({
  thread,
  size = "icon-adaptive",
  onArchiveChange,
}: {
  thread: ThreadSummaryDto;
  size?: "icon-adaptive" | "icon-touch";
  onArchiveChange?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const archived = thread.archivedAt !== null;
  const archive = useMutation({
    mutationFn: () =>
      client.chat.updateThread({ id: thread.id, archived: !archived }),
    onSuccess: () => {
      toast.success(
        archived ? t`Unarchived the thread.` : t`Archived the thread.`,
      );
      onArchiveChange?.();
    },
    onError: () => {
      toast.error(
        archived
          ? t`Could not unarchive the thread.`
          : t`Could not archive the thread.`,
      );
    },
  });

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size={size}
            aria-label={t`Thread actions`}
          />
        }
      >
        <EllipsisIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup>
        <MediaMenuItem scope={thread.id} />
        <MenuItem
          onClick={() => {
            archive.mutate();
          }}
        >
          {archived ? (
            <>
              <ArchiveRestoreIcon aria-hidden />
              <Trans>Unarchive</Trans>
            </>
          ) : (
            <>
              <ArchiveIcon aria-hidden />
              <Trans>Archive</Trans>
            </>
          )}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
