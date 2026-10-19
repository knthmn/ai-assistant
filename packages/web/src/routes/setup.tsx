import { Trans } from "@lingui/react/macro";
import { startRegistration } from "@simplewebauthn/browser";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { AuthPanel, type AuthPanelError } from "@/components/AuthPanel";
import { type AuthFailure, authFailure } from "@/lib/authErrors";
import { client, orpc } from "@/lib/orpc";

export const Route = createFileRoute("/setup")({
  component: SetupPage,
});

function SetupPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [token] = useState(() =>
    new URLSearchParams(window.location.hash.slice(1)).get("token"),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthPanelError | null>(null);
  // bearer:disable javascript_lang_observable_timing
  const hasToken = token !== null && token !== "";

  async function createPasskey(setupToken: string) {
    setBusy(true);
    try {
      const { challengeId, options } = await client.auth.setupOptions({
        token: setupToken,
      });
      const response = await startRegistration({ optionsJSON: options });
      const status = await client.auth.setup({
        token: setupToken,
        challengeId,
        response,
      });
      window.history.replaceState(null, "", window.location.pathname);
      queryClient.setQueryData(orpc.auth.status.queryKey(), status);
      await navigate({ to: "/" });
    } catch (failure) {
      setError((current) => ({
        key: (current?.key ?? 0) + 1,
        message: <SetupError failure={authFailure(failure)} />,
      }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthPanel
      title={<Trans>Add a passkey</Trans>}
      description={
        hasToken ? (
          <Trans>
            Create a passkey on this device. You use it to sign in to the
            assistant.
          </Trans>
        ) : (
          <SetupError failure="setupLinkInvalid" />
        )
      }
      action={hasToken ? <Trans>Create passkey</Trans> : null}
      busy={busy}
      error={error}
      onAction={() => {
        if (hasToken) void createPasskey(token);
      }}
    />
  );
}

function SetupError({ failure }: { failure: AuthFailure }) {
  switch (failure) {
    case "cancelled":
      return <Trans>Creating the passkey was cancelled. Try again.</Trans>;
    case "alreadyRegistered":
      return (
        <Trans>
          This device already has a passkey for the assistant.{" "}
          <Link to="/login" className="underline underline-offset-2">
            Sign in with it
          </Link>
          .
        </Trans>
      );
    case "setupLinkInvalid":
      return (
        <Trans>
          This setup link is incomplete, has expired or was already used. Run
          passkey:add on the server for a new link, or{" "}
          <Link to="/login" className="underline underline-offset-2">
            sign in
          </Link>{" "}
          with a passkey you already have.
        </Trans>
      );
    case "unavailable":
      return (
        <Trans>
          Could not reach the server. Check your connection and try again.
        </Trans>
      );
    default:
      return <Trans>Could not create the passkey. Try again.</Trans>;
  }
}
