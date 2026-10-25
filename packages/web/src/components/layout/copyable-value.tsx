import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

export function CopyableValue({
  value,
  copyLabel,
  describedBy,
  onCopy,
}: {
  value: string;
  copyLabel: ReactNode;
  describedBy?: string;
  onCopy: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <code className="min-w-0 flex-1 rounded-lg bg-panel px-3 py-2 font-mono text-xs break-all">
        {value}
      </code>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-describedby={describedBy}
        className="self-start sm:self-auto"
        onClick={onCopy}
      >
        {copyLabel}
      </Button>
    </div>
  );
}
