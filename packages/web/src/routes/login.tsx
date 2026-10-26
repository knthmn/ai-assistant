import { Trans } from "@lingui/react/macro";
import { startAuthentication } from "@simplewebauthn/browser";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import * as z from "zod";

import { AuthPanel, type AuthPanelError } from "@/components/AuthPanel";
import { isAppPath } from "@/lib/appPath";
import { type AuthFailure, authFailure } from "@/lib/authErrors";
import { client, orpc } from "@/lib/orpc";

export const Route = createFileRoute("/login")({
  validateSearch: z.object({
    reason: z.enum(["expired"]).optional(),
    redirect: z.string().refine(isAppPath).optional().catch(undefined),
  }),
  component: LoginPage,
});

function LoginPage() {
  const { reason, redirect } = Route.useSearch();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthPanelError | null>(null);

  async function signIn() {
    setBusy(true);
    try {
      const { challengeId, options } = await client.auth.signInOptions();
      const response = await startAuthentication({ optionsJSON: options });
      const status = await client.auth.signIn({ challengeId, response });
      queryClient.setQueryData(orpc.auth.status.queryKey(), status);
      await navigate({ href: redirect ?? "/" });
    } catch (failure) {
      setError((current) => ({
        key: (current?.key ?? 0) + 1,
        message: <SignInError failure={authFailure(failure)} />,
      }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthPanel
      title={<Trans>Sign in</Trans>}
      description={
        reason === "expired" ? (
          <Trans>Your session ended. Sign in again to continue.</Trans>
        ) : (
          <Trans>Use the passkey you created for this assistant.</Trans>
        )
      }
      action={<Trans>Sign in with passkey</Trans>}
      busy={busy}
      error={error}
      onAction={() => void signIn()}
    />
  );
}

function SignInError({ failure }: { failure: AuthFailure }) {
  switch (failure) {
    case "cancelled":
      return <Trans>Sign-in was cancelled. Try again.</Trans>;
    case "unknownPasskey":
      return (
        <Trans>
          This passkey is not registered here. Choose another passkey, or add
          one with passkey:add on the server.
        </Trans>
      );
    case "unavailable":
      return (
        <Trans>
          Could not reach the server. Check your connection and try again.
        </Trans>
      );
    default:
      return <Trans>Sign-in failed. Try again.</Trans>;
  }
}
