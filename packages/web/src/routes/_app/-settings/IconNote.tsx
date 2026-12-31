import { cn } from "cn";
import { CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

export function IconNote({
  id,
  tone,
  children,
}: {
  id?: string | undefined;
  tone: "warning" | "error";
  children: ReactNode;
}) {
  const Icon = tone === "error" ? CircleAlertIcon : TriangleAlertIcon;
  return (
    <div id={id} className="flex items-start gap-1.5 text-sm">
      <Icon
        aria-hidden
        className={cn(
          "mt-0.5 size-4 shrink-0",
          tone === "error" ? "text-destructive" : "text-warning",
        )}
      />
      <div className="min-w-0 text-pretty break-words">{children}</div>
    </div>
  );
}
