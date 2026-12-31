import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { cn } from "cn";
import { CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

export function returnFocusOnRemoval(node: HTMLElement | null) {
  if (node === null) return;
  return () => {
    if (!node.contains(document.activeElement)) return;
    const page = node.closest("[data-focus-scope]");
    page
      ?.querySelector<HTMLElement>("[data-focus-fallback]")
      ?.focus({ preventScroll: true });
  };
}

type RetryProps = {
  retrying: boolean;
  onRetry: () => void;
  announced?: boolean;
};

export function RetryNotice({
  tone,
  retrying,
  onRetry,
  announced = true,
  children,
}: RetryProps & { tone: "warning" | "error"; children: ReactNode }) {
  const Icon = tone === "error" ? CircleAlertIcon : TriangleAlertIcon;
  return (
    <div
      ref={returnFocusOnRemoval}
      role={announced ? "alert" : undefined}
      className="flex min-h-11 items-center justify-between gap-3 text-sm"
    >
      <p
        className={cn(
          "flex min-w-0 items-center gap-1.5",
          tone === "error" ? "text-destructive" : "text-warning-foreground",
        )}
      >
        <Icon aria-hidden className="size-4 shrink-0" />
        <span>{children}</span>
      </p>
      <Button
        type="button"
        variant="outline"
        isPending={retrying}
        className="relative shrink-0 pointer-coarse:h-11 [&>svg]:absolute"
        onClick={onRetry}
      >
        <span className={cn(retrying && "opacity-0")}>
          <Trans>Try again</Trans>
        </span>
      </Button>
    </div>
  );
}

export function useUpdateTime(): (time: number) => string {
  const { i18n } = useLingui();
  return (time) => {
    const today = new Date(time).toDateString() === new Date().toDateString();
    return new Intl.DateTimeFormat(i18n.locale, {
      ...(today ? {} : { dateStyle: "medium" }),
      timeStyle: "short",
    }).format(time);
  };
}

export function UpdateNotice({
  lost,
  updatedAt,
  retrying,
  onRetry,
  announced = true,
}: RetryProps & { lost: boolean; updatedAt: number | undefined }) {
  const updateTime = useUpdateTime();
  const time = updatedAt === undefined ? undefined : updateTime(updatedAt);
  return (
    <RetryNotice
      tone="warning"
      retrying={retrying}
      onRetry={onRetry}
      announced={announced}
    >
      {lost ? (
        time === undefined ? (
          <Trans>Not connected.</Trans>
        ) : (
          <Trans>Not connected. Last updated {time}.</Trans>
        )
      ) : (
        <Trans>Could not update. Last updated {time}.</Trans>
      )}
    </RetryNotice>
  );
}
