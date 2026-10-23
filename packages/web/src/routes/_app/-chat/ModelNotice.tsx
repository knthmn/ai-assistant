import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { TriangleAlertIcon } from "lucide-react";

import { textLinkClass } from "@/components/settings";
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
        className="mx-auto flex max-w-4xl gap-2.5 rounded-lg bg-amber-500/12 px-3 py-2.5 text-sm text-amber-950 dark:text-amber-100"
      >
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p className="text-pretty">
          <Trans>
            The assistant cannot answer until a model is set up.{" "}
            <Link to="/settings/general" className={textLinkClass}>
              Choose a model in Settings
            </Link>
          </Trans>
        </p>
      </div>
    </div>
  );
}
