import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { CircleAlertIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { type ReactNode, type RefObject, useRef } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";

export function SettingsDialog({
  title,
  icon,
  initialFocus,
  finalFocus,
  wide = false,
  busy = false,
  onClose,
  footer,
  children,
}: {
  title: string;
  icon?: ReactNode;
  finalFocus?: () => HTMLElement | null;
  initialFocus?: RefObject<HTMLElement | null> | undefined;
  wide?: boolean;
  busy?: boolean;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        initialFocus={initialFocus ?? heading}
        finalFocus={finalFocus}
        showCloseButton={false}
        className={cn(
          "flex max-h-[calc(100dvh-1rem)] flex-col gap-0 overflow-hidden p-0 wrap-anywhere max-sm:max-w-[calc(100%-1rem)] pointer-coarse:[&_button]:min-h-11",
          wide ? "sm:max-w-160" : "sm:max-w-130",
        )}
      >
        <div className="flex max-h-[30dvh] items-start gap-2.5 overflow-y-auto border-b py-3 ps-5 pe-2">
          {icon}
          <DialogTitle
            ref={heading}
            tabIndex={-1}
            className="min-w-0 flex-1 self-center text-base/6 font-semibold outline-none"
          >
            {title}
          </DialogTitle>
          <DialogClose
            render={
              <Button
                variant="ghost"
                disabled={busy}
                size="icon-adaptive"
                aria-label={t`Close`}
                className="-my-1.5"
              />
            }
          >
            <XIcon aria-hidden />
          </DialogClose>
        </div>
        <div className="flex min-h-0 flex-col gap-6 overflow-y-auto p-5">
          {children}
        </div>
        {footer && (
          <div className="flex max-h-[40dvh] shrink-0 flex-wrap items-center justify-end gap-2 overflow-y-auto border-t px-5 py-3">
            {footer}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function Attention({
  danger = false,
  children,
}: {
  danger?: boolean;
  children: ReactNode;
}) {
  const Icon = danger ? CircleAlertIcon : TriangleAlertIcon;
  return (
    <div
      className={cn(
        "flex items-start gap-1.5 text-sm text-pretty",
        danger ? "text-destructive" : "text-warning-foreground",
      )}
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-4 gap-y-0.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-y-2">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 wrap-anywhere max-sm:mb-2">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Part({
  title,
  extra,
  children,
}: {
  title: ReactNode;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{title}</h3>
        {extra}
      </div>
      {children}
    </div>
  );
}
