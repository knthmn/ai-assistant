import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Trans } from "@lingui/react/macro";
import type { ReactElement, ReactNode, RefObject } from "react";

import { Button } from "@/components/ui/button";

export function ConfirmDialog({
  trigger,
  triggerLabel,
  open,
  onOpenChange,
  finalFocus,
  title,
  confirmLabel,
  onConfirm,
  children,
}: {
  trigger?: ReactElement;
  triggerLabel?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  finalFocus?: RefObject<HTMLElement | null>;
  title: string;
  confirmLabel: string;
  onConfirm: () => void;
  children: ReactNode;
}) {
  return (
    <AlertDialog.Root
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined
        ? {}
        : {
            onOpenChange: (next: boolean) => {
              onOpenChange(next);
            },
          })}
    >
      {trigger === undefined ? null : (
        <AlertDialog.Trigger render={trigger}>
          {triggerLabel}
        </AlertDialog.Trigger>
      )}
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 min-h-dvh bg-black/40" />
        <AlertDialog.Popup
          {...(finalFocus === undefined ? {} : { finalFocus })}
          className="fixed top-1/2 left-1/2 z-50 flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl bg-popover p-6 text-popover-foreground shadow-lg outline-none"
        >
          <AlertDialog.Title className="text-lg font-semibold">
            {title}
          </AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground">
            {children}
          </AlertDialog.Description>
          <div className="flex flex-wrap justify-end gap-3">
            <AlertDialog.Close render={<Button variant="outline" />}>
              <Trans>Cancel</Trans>
            </AlertDialog.Close>
            <AlertDialog.Close
              render={<Button variant="destructive" />}
              onClick={onConfirm}
            >
              {confirmLabel}
            </AlertDialog.Close>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
