import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode, Ref } from "react";

import { Button } from "@/components/ui/button";
import { textLinkClass } from "@/components/ui/text-link";

export function LoadState({
  failed,
  retrying = false,
  onRetry,
  loading,
  error,
  className,
}: {
  failed: boolean;
  retrying?: boolean;
  onRetry: () => void;
  loading: ReactNode;
  error: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn("flex flex-col items-start gap-3 text-sm", className)}
    >
      {failed ? (
        <>
          <p className="text-destructive">{error}</p>
          <Button
            type="button"
            variant="outline"
            isPending={retrying}
            onClick={onRetry}
          >
            <Trans>Try again</Trans>
          </Button>
        </>
      ) : (
        <p className="text-muted-foreground">{loading}</p>
      )}
    </div>
  );
}

export function EmptyState({
  children,
  action = <TalkToAssistantLink />,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg bg-panel p-4 text-sm">
      <p className="max-w-prose text-pretty text-muted-foreground">
        {children}
      </p>
      {action}
    </div>
  );
}

export function TalkToAssistantLink() {
  return (
    <Link to="/" className={textLinkClass}>
      <Trans>Talk to the assistant</Trans>
    </Link>
  );
}

export function StatusMessage({
  ref,
  tone = "muted",
  children,
}: {
  ref?: Ref<HTMLParagraphElement>;
  tone?: "muted" | "error";
  children: ReactNode;
}) {
  return (
    <p
      ref={ref}
      tabIndex={-1}
      role="status"
      className={cn(
        "text-sm outline-none empty:sr-only",
        tone === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {children}
    </p>
  );
}
