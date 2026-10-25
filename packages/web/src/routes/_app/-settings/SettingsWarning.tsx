import { Collapsible } from "@base-ui/react/collapsible";
import { Trans } from "@lingui/react/macro";
import { cn } from "cn";
import { TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { textLinkClass } from "@/components/ui/text-link";

export function WarningNote({
  id,
  summary,
  children,
}: {
  id?: string;
  summary?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Alert id={id} role="note" variant="warning">
      <TriangleAlertIcon aria-hidden />
      {summary === undefined ? (
        <AlertDescription>
          <p className="text-pretty">{children}</p>
        </AlertDescription>
      ) : (
        <Collapsible.Root
          open={open}
          onOpenChange={setOpen}
          className="flex min-w-0 flex-1 flex-col gap-1.5"
        >
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <p className="min-w-0 flex-1 basis-56 text-pretty">{summary}</p>
            <Collapsible.Trigger
              className={cn(textLinkClass, "-my-0.5 ms-auto shrink-0")}
            >
              {open ? <Trans>Hide details</Trans> : <Trans>Details</Trans>}
            </Collapsible.Trigger>
          </div>
          <Collapsible.Panel>
            <p className="text-pretty">{children}</p>
          </Collapsible.Panel>
        </Collapsible.Root>
      )}
    </Alert>
  );
}

export function WildcardHostWarning() {
  return (
    <WarningNote
      summary={
        <Trans>
          A wildcard also matches subdomains that others may control.
        </Trans>
      }
    >
      <Trans>
        A wildcard includes subdomains at any depth, but not the domain itself.
        Unrelated users may control some subdomains. A host restriction does not
        authorize API access or guarantee who owns content there.
      </Trans>
    </WarningNote>
  );
}
