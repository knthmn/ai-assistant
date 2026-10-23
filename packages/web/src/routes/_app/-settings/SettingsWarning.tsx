import { Collapsible } from "@base-ui/react/collapsible";
import { Trans } from "@lingui/react/macro";
import { TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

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
    <div
      id={id}
      role="note"
      className="flex w-full gap-2.5 rounded-lg bg-amber-500/12 px-3 py-2.5 text-sm text-amber-950 dark:text-amber-100"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      {summary === undefined ? (
        <p className="text-pretty">{children}</p>
      ) : (
        <Collapsible.Root
          open={open}
          onOpenChange={setOpen}
          className="flex min-w-0 flex-1 flex-col gap-1.5"
        >
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <p className="min-w-0 flex-1 basis-56 text-pretty">{summary}</p>
            <Collapsible.Trigger className="-my-0.5 ms-auto inline-flex min-h-6 shrink-0 items-center font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              {open ? <Trans>Hide details</Trans> : <Trans>Details</Trans>}
            </Collapsible.Trigger>
          </div>
          <Collapsible.Panel>
            <p className="text-pretty">{children}</p>
          </Collapsible.Panel>
        </Collapsible.Root>
      )}
    </div>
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
