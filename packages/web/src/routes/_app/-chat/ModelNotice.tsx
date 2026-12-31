import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { TriangleAlertIcon } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { modelStatusQueryKey } from "@/lib/modelSettings";
import { client } from "@/lib/orpc";

export function ModelNotice() {
  const status = useQuery({
    queryKey: modelStatusQueryKey,
    queryFn: () => client.models.status(),
  });

  if (status.data?.ready !== false) return null;

  return (
    <div className="px-3 pt-2 md:px-6">
      <div
        role="note"
        className="pointer-events-auto mx-auto flex max-w-4xl items-center gap-3 rounded-lg border bg-background px-3 py-2 text-sm"
      >
        <TriangleAlertIcon
          aria-hidden
          className="size-4 shrink-0 text-warning-foreground"
        />
        <p className="min-w-0 flex-1 text-pretty">
          <Trans>The assistant cannot answer until you choose a model.</Trans>
        </p>
        <Link
          to="/settings/models"
          className={buttonVariants({
            variant: "outline",
            className: "pointer-coarse:h-11",
          })}
        >
          <Trans>Choose model</Trans>
        </Link>
      </div>
    </div>
  );
}
