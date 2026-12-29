import { Trans } from "@lingui/react/macro";
import type { ReactElement, ReactNode, RefObject } from "react";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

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
    <AlertDialog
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
        <AlertDialogTrigger render={trigger}>{triggerLabel}</AlertDialogTrigger>
      )}
      <AlertDialogContent
        className="max-h-[calc(100dvh-1rem)] overflow-y-auto wrap-anywhere pointer-coarse:[&_button]:min-h-11"
        {...(finalFocus === undefined ? {} : { finalFocus })}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{children}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogCancel variant="destructive" onClick={onConfirm}>
            {confirmLabel}
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
