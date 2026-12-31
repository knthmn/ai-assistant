import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { getI18n } from "@/lib/lingui";
import { oauthErrorCode, oauthQueryKey } from "@/lib/oauthQuery";
import { client, orpc } from "@/lib/orpc";

import { captureOAuthCallback } from "./-oauthCallback";

export const Route = createFileRoute("/oauth/callback")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Connect account · AI Assistant`) }],
  }),
  component: OAuthCallbackPage,
});

type CallbackStatus =
  | "working"
  | "signedOut"
  | "invalid"
  | "denied"
  | "client"
  | "expired"
  | "admin"
  | "duplicate"
  | "identityMismatch"
  | "flowInvalid"
  | "upstream"
  | "failed";

function failureStatus(error: unknown, providerError: boolean): CallbackStatus {
  if (error instanceof ORPCError && error.code === "UNAUTHORIZED") {
    return "signedOut";
  }
  if (oauthErrorCode(error) === "OAUTH_ADMIN_REQUIRED") return "admin";
  if (providerError) return "denied";
  switch (oauthErrorCode(error)) {
    case "OAUTH_SECRET_EXPIRED":
      return "expired";
    case "OAUTH_NOT_READY":
      return "client";
    case "OAUTH_DUPLICATE":
      return "duplicate";
    case "OAUTH_IDENTITY_MISMATCH":
      return "identityMismatch";
    case "OAUTH_FLOW_INVALID":
      return "flowInvalid";
    case "OAUTH_UPSTREAM":
      return "upstream";
    default:
      return "failed";
  }
}

export function OAuthCallbackPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const started = useRef(false);
  const [status, setStatus] = useState<CallbackStatus>("working");

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const capture = captureOAuthCallback(window.location, window.history);

    async function complete() {
      if (capture.kind === "invalid") {
        setStatus("invalid");
        return;
      }
      const { input, providerError } = capture;
      try {
        const initialAuth = await client.auth.status();
        queryClient.setQueryData(orpc.auth.status.queryKey(), initialAuth);
        if (!initialAuth.signedIn) {
          setStatus("signedOut");
          return;
        }
        const output = await client.oauth.completeConnect(input);
        const refreshedAuth = await client.auth.status();
        queryClient.setQueryData(orpc.auth.status.queryKey(), refreshedAuth);
        if (!refreshedAuth.signedIn) {
          setStatus("signedOut");
          return;
        }
        await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
        await navigate({
          to: "/settings/accounts",
          search: { oauth: "connected" },
          hash: `${output.connection ? "connection" : "oauth"}-${output.integrationId}`,
        });
      } catch (error) {
        setStatus(failureStatus(error, providerError));
      }
    }

    void complete();
  }, [navigate, queryClient]);

  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <section className="flex w-full max-w-md flex-col items-start gap-4 rounded-lg border bg-card p-6 shadow-sm">
        <h1 className="text-xl font-semibold text-balance">
          <Trans>Connect OAuth account</Trans>
        </h1>
        <div role="status" className="flex flex-col items-start gap-4 text-sm">
          {status === "working" ? (
            <p className="text-muted-foreground">
              <Trans>Completing the secure connection…</Trans>
            </p>
          ) : null}
          {status === "signedOut" ? (
            <>
              <p className="text-pretty">
                <Trans>
                  Your session ended. Sign in, return to Settings, and start
                  Connect account again.
                </Trans>
              </p>
              <Button
                render={<Link to="/login" search={{ reason: "expired" }} />}
                nativeButton={false}
              >
                <Trans>Sign in</Trans>
              </Button>
            </>
          ) : null}
          {status === "invalid" ? (
            <>
              <p className="text-pretty">
                <Trans>
                  This callback is incomplete or malformed. Return to Settings
                  and start Connect account again.
                </Trans>
              </p>
              <SettingsLink />
            </>
          ) : null}
          {status === "denied" ? (
            <>
              <p className="text-pretty">
                <Trans>
                  The service did not authorize the account. Return to Settings
                  and retry when you are ready.
                </Trans>
              </p>
              <SettingsLink />
            </>
          ) : null}
          {status === "admin" && (
            <>
              <p>
                <Trans>
                  Ask your Microsoft administrator to approve this app, then
                  sign in again.
                </Trans>
              </p>
              <SettingsLink />
            </>
          )}
          {status === "expired" && (
            <>
              <p>
                <Trans>
                  The client secret expired. Create a new one in Microsoft Entra
                  and replace it in Settings.
                </Trans>
              </p>
              <SettingsLink />
            </>
          )}
          {status === "client" && (
            <>
              <p>
                <Trans>
                  Check the client ID and secret in Settings and sign in again.
                </Trans>
              </p>
              <SettingsLink />
            </>
          )}
          {status === "duplicate" && (
            <>
              <p>
                <Trans>
                  This account is already connected. Open the existing
                  connection in Settings.
                </Trans>
              </p>
              <SettingsLink />
            </>
          )}
          {status === "identityMismatch" ? (
            <>
              <p className="text-pretty">
                <Trans>
                  The service returned a different identity than the account you
                  reconnected. Reconnect with the original identity, or use
                  Connect account in Settings to add a different identity.
                </Trans>
              </p>
              <SettingsLink />
            </>
          ) : null}
          {status === "flowInvalid" ? (
            <>
              <p className="text-pretty">
                <Trans>
                  This connection expired or was already used. Return to
                  Settings and start Connect account again.
                </Trans>
              </p>
              <SettingsLink />
            </>
          ) : null}
          {status === "upstream" ? (
            <>
              <p className="text-pretty">
                <Trans>
                  The service did not complete the connection. Return to
                  Settings and start Connect account again later.
                </Trans>
              </p>
              <SettingsLink />
            </>
          ) : null}
          {status === "failed" ? (
            <>
              <p className="text-pretty">
                <Trans>
                  The account could not be connected. Return to Settings and
                  start a new connection.
                </Trans>
              </p>
              <SettingsLink />
            </>
          ) : null}
        </div>
      </section>
    </main>
  );
}

function SettingsLink() {
  return (
    <Button
      render={<Link to="/settings/accounts" />}
      nativeButton={false}
      variant="outline"
    >
      <Trans>Return to Settings</Trans>
    </Button>
  );
}
