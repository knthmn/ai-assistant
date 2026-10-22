import { Trans } from "@lingui/react/macro";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

export function WarningNote({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      role="note"
      className="flex gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-950 dark:text-amber-100"
    >
      <TriangleAlertIcon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <p className="text-pretty">{children}</p>
    </div>
  );
}

export function WildcardHostWarning() {
  return (
    <WarningNote>
      <Trans>
        A wildcard includes subdomains at any depth, but not the domain itself.
        Unrelated users may control some subdomains. A host restriction does not
        authorize API access or guarantee who owns content there.
      </Trans>
    </WarningNote>
  );
}
