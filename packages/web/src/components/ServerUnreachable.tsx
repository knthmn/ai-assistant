import { Trans } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { AuthPanel, type AuthPanelError } from "@/components/AuthPanel";
import { loadAuthStatus } from "@/lib/authStatus";

export function ServerUnreachable() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthPanelError | null>(null);
  const server = window.location.host;

  async function retry() {
    setBusy(true);
    setError(null);
    try {
      await loadAuthStatus(queryClient);
      await router.invalidate();
    } catch {
      setError({ key: 1, message: <Trans>Still no answer.</Trans> });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthPanel
      title={<Trans>Can’t reach the server</Trans>}
      description={
        <Trans>
          {server} did not answer. Check your connection and try again.
        </Trans>
      }
      action={<Trans>Try again</Trans>}
      busy={busy}
      error={error}
      onAction={() => void retry()}
    />
  );
}
