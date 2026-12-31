import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import { type ReactNode, type RefObject, useRef } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

export function BehaviorDialog({
  title,
  children,
  footer,
  onClose,
  finalFocus,
  initialFocus,
  confirm = false,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  finalFocus: () => HTMLElement | null;
  initialFocus?: RefObject<HTMLElement | null>;
  confirm?: boolean;
  busy?: boolean;
}) {
  const Root = confirm ? AlertDialog : Dialog;
  const Content = confirm ? AlertDialogContent : DialogContent;
  const Title = confirm ? AlertDialogTitle : DialogTitle;
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Content
        {...(confirm ? {} : { showCloseButton: false })}
        finalFocus={finalFocus}
        initialFocus={initialFocus ?? heading}
        className={cn(
          "flex max-h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] flex-col gap-0 p-0 text-sm",
          confirm
            ? "data-[size=default]:max-w-[calc(100%-1rem)] data-[size=default]:sm:max-w-md"
            : "sm:max-w-2xl",
        )}
      >
        <div className="flex items-center justify-between gap-2 border-b px-5 py-1.5">
          <Title
            ref={heading}
            tabIndex={-1}
            className="min-w-0 text-base font-semibold text-balance wrap-anywhere outline-none"
          >
            {title}
          </Title>
          <Button
            type="button"
            variant="ghost"
            size="icon-adaptive"
            className="-me-2"
            disabled={busy}
            onClick={onClose}
          >
            <XIcon aria-hidden />
            <span className="sr-only">
              <Trans>Close</Trans>
            </span>
          </Button>
        </div>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 py-4 wrap-anywhere">
          {children}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3 [&_button]:pointer-coarse:h-11">
          {footer}
        </div>
      </Content>
    </Root>
  );
}

export function useCopyText() {
  const { t } = useLingui();
  return async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t`Text copied.`);
    } catch {
      toast.error(t`Could not copy the text. Select it and copy it.`);
    }
  };
}
