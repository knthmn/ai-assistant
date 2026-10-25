import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { TriangleAlertIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { textLinkClass } from "@/components/ui/text-link";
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
      <div className="pointer-events-auto mx-auto max-w-4xl rounded-lg bg-background">
        <Alert role="note" variant="warning">
          <TriangleAlertIcon aria-hidden />
          <AlertDescription>
            <p className="text-pretty">
              <Trans>
                The assistant cannot answer until a model is set up.{" "}
                <Link to="/settings/general" className={textLinkClass}>
                  Choose a model in Settings
                </Link>
              </Trans>
            </p>
          </AlertDescription>
        </Alert>
      </div>
    </div>
  );
}
