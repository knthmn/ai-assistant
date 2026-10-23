import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";

export function AppLogo({
  className,
  decorative = false,
}: {
  className?: string;
  decorative?: boolean;
}) {
  const { t } = useLingui();

  return (
    <svg
      viewBox="0 0 64 64"
      {...(decorative
        ? { "aria-hidden": true }
        : { role: "img", "aria-label": t`AI Assistant` })}
      className={cn("rounded-lg", className)}
    >
      <rect width="64" height="64" className="fill-primary" />
      <rect
        x="16"
        y="16"
        width="32"
        height="32"
        className="fill-primary-foreground"
      />
    </svg>
  );
}
