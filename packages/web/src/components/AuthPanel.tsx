import { type ReactNode, useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";

export type AuthPanelError = { key: number; message: ReactNode };

export function AuthPanel({
  title,
  description,
  action,
  busy,
  error,
  onAction,
}: {
  title: ReactNode;
  description: ReactNode;
  action: ReactNode | null;
  busy: boolean;
  error: AuthPanelError | null;
  onAction: () => void;
}) {
  const alertRef = useRef<HTMLParagraphElement>(null);
  const errorKey = error?.key;

  useEffect(() => {
    if (errorKey !== undefined) alertRef.current?.focus();
  }, [errorKey]);

  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="flex w-full max-w-sm flex-col gap-4">
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="text-muted-foreground">{description}</p>
        {action !== null && (
          <Button type="button" size="lg" onClick={onAction} isPending={busy}>
            {action}
          </Button>
        )}
        <p
          ref={alertRef}
          role="alert"
          tabIndex={-1}
          className="text-sm text-destructive outline-none"
        >
          <span key={error?.key}>{error?.message}</span>
        </p>
      </div>
    </main>
  );
}
