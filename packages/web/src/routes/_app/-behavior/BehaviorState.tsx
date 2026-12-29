import { Trans } from "@lingui/react/macro";
import { CircleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

export function About({ children }: { children: ReactNode }) {
  return (
    <p className="max-w-2xl pb-4 text-sm text-pretty text-muted-foreground">
      {children}
    </p>
  );
}

export function Problem({ children }: { children: ReactNode }) {
  return (
    <span className="flex items-start gap-1.5 text-sm text-destructive">
      <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </span>
  );
}

export function LoadState({
  query,
  loading,
  error,
}: {
  query: {
    isError: boolean;
    isFetching: boolean;
    refetch: () => Promise<unknown>;
  };
  loading: string;
  error: string;
}) {
  if (query.isError)
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 border-y py-3"
      >
        <Problem>{error}</Problem>
        <Button
          type="button"
          variant="outline"
          className="pointer-coarse:h-11"
          isPending={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <Trans>Try again</Trans>
        </Button>
      </div>
    );
  return (
    <div role="status" className="flex flex-col divide-y border-y">
      <span className="sr-only">{loading}</span>
      {[72, 48, 64, 56].map((width) => (
        <span key={width} className="flex flex-col gap-2.5 py-4">
          <span
            className="h-3 rounded bg-muted"
            style={{ width: `${String(width)}%` }}
          />
          <span className="h-2.5 w-24 rounded bg-muted" />
        </span>
      ))}
    </div>
  );
}
