import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  EllipsisIcon,
  PencilIcon,
  SearchIcon,
} from "lucide-react";
import { type Ref, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";
import { client } from "@/lib/orpc";

import { isPlainClick, type NavLinkClick } from "../-frame/navItems";
import { MediaMenuItem } from "./MediaMenuItem";

export function ThreadActions({
  thread,
  size = "icon-adaptive",
  onArchiveChange,
  onRename,
  onSearch,
  triggerRef,
  row,
}: {
  thread: ThreadSummaryDto;
  size?: "icon-adaptive" | "icon-touch";
  onArchiveChange?: (() => void) | undefined;
  onRename?: (() => void) | undefined;
  onSearch?: (() => void) | undefined;
  triggerRef?: Ref<HTMLButtonElement> | undefined;
  row?: {
    label: string;
    showTitle: () => boolean;
    replaceMedia: boolean;
    tabIndex: number;
    onFocus: () => void;
    onLinkClick: NavLinkClick | undefined;
  };
}) {
  const { t } = useLingui();
  const movesFocus = useRef(false);
  const [fullTitle, setFullTitle] = useState(false);
  const archived = thread.archivedAt !== null;
  const archive = useMutation({
    mutationFn: (wasArchived: boolean) =>
      client.chat.updateThread({ id: thread.id, archived: !wasArchived }),
    onSuccess: (_, wasArchived) => {
      toast.success(
        wasArchived ? t`Unarchived the thread.` : t`Archived the thread.`,
        {
          action: {
            label: t`Undo`,
            onClick: () => {
              void client.chat
                .updateThread({ id: thread.id, archived: wasArchived })
                .catch(() => {
                  toast.error(
                    t`Could not undo. Try again from the thread’s menu.`,
                  );
                });
            },
          },
          classNames: { actionButton: "pointer-coarse:min-h-11" },
        },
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
    <Menu
      onOpenChange={(open) => {
        if (open) {
          movesFocus.current = false;
          setFullTitle(row?.showTitle() ?? false);
        }
      }}
    >
      <MenuTrigger
        render={
          <Button
            ref={triggerRef}
            type="button"
            variant="ghost"
            size={size}
            aria-label={row?.label ?? t`Thread actions`}
            tabIndex={row?.tabIndex}
            onFocus={row?.onFocus}
            className={
              row === undefined
                ? undefined
                : "w-7 text-muted-foreground opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-popup-open:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100"
            }
          />
        }
      >
        <EllipsisIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup finalFocus={() => !movesFocus.current}>
        {fullTitle && (
          <p className="max-w-64 border-b px-2.5 pt-1.5 pb-2 text-xs wrap-anywhere text-muted-foreground">
            {thread.title}
          </p>
        )}
        {onRename !== undefined && (
          <MenuItem
            onClick={() => {
              movesFocus.current = true;
              onRename();
            }}
          >
            <PencilIcon aria-hidden />
            <Trans>Rename</Trans>
          </MenuItem>
        )}
        {onSearch !== undefined && (
          <MenuItem
            className="md:hidden"
            onClick={() => {
              movesFocus.current = true;
              onSearch();
            }}
          >
            <SearchIcon aria-hidden />
            <Trans>Search in this thread</Trans>
          </MenuItem>
        )}
        <MediaMenuItem
          scope={thread.id}
          replace={row?.replaceMedia ?? false}
          onClick={(event) => {
            if (!isPlainClick(event)) return;
            movesFocus.current = true;
            row?.onLinkClick?.(event);
          }}
        />
        <MenuItem
          disabled={archive.isPending}
          onClick={() => {
            archive.mutate(archived);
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
