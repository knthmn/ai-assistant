import { Trans, useLingui as useLinguiMacro } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { OAuthIntegrationDto } from "@/definitions/oauth.defn";
import { oauthErrorCode, oauthQueryKey } from "@/lib/oauthQuery";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import { OAuthAccount, type OAuthAccountOutcome } from "./OAuthAccount";
import { OAuthClientForm } from "./OAuthClientForm";
import {
  OAuthConfigurationChange,
  OAuthConfigurationDetails,
  OAuthRevealWarning,
} from "./OAuthConfiguration";
import { WildcardHostWarning } from "./SettingsWarning";

type SectionStatus = "removed" | "revocation" | "missing";

export function OAuthSection({
  connectedIntegrationId,
  onConnectedShown,
}: {
  connectedIntegrationId?: string | undefined;
  onConnectedShown?: () => void;
}) {
  const oauth = useQuery({
    queryKey: oauthQueryKey,
    queryFn: () => client.oauth.list(),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const [status, setStatus] = useState<{
    key: number;
    kind: SectionStatus | null;
  }>({ key: 0, kind: null });
  const statusRef = useRef<HTMLDivElement>(null);

  function announce(kind: SectionStatus) {
    flushSync(() => {
      setStatus((current) => ({ key: current.key + 1, kind }));
    });
    statusRef.current?.focus();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>
            <Trans>OAuth accounts</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          <Trans>
            The assistant declares the OAuth services it needs. Review each
            exact configuration, add the client registration, and connect your
            accounts.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div
          ref={statusRef}
          tabIndex={-1}
          role="status"
          className={
            status.kind === "revocation"
              ? "text-sm text-destructive outline-none not-empty:mb-4"
              : "text-sm text-muted-foreground outline-none not-empty:mb-4"
          }
        >
          {status.kind === null ? null : (
            <p key={status.key}>
              <SectionStatusText kind={status.kind} />
            </p>
          )}
        </div>
        {oauth.data === undefined ? (
          <div role="status" className="flex flex-col items-start gap-3">
            {oauth.isError && !oauth.isFetching ? (
              <>
                <p className="text-destructive">
                  <Trans>Could not load OAuth accounts. Try again.</Trans>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void oauth.refetch()}
                >
                  <Trans>Try again</Trans>
                </Button>
              </>
            ) : (
              <p className="text-muted-foreground">
                <Trans>Loading OAuth accounts…</Trans>
              </p>
            )}
          </div>
        ) : oauth.data.integrations.length === 0 ? (
          <div className="flex flex-col items-start gap-2 text-sm">
            <p className="text-pretty text-muted-foreground">
              <Trans>
                There are no OAuth integrations yet. Ask the assistant to set up
                access to a service, and its declaration appears here for
                review.
              </Trans>
            </p>
            <Link
              to="/"
              className="inline-flex min-h-6 items-center font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              <Trans>Talk to the assistant</Trans>
            </Link>
          </div>
        ) : (
          <ul className="flex flex-col gap-4">
            {oauth.data.integrations.map((integration) => (
              <li key={integration.id}>
                <OAuthIntegration
                  integration={integration}
                  redirectUri={oauth.data.redirectUri}
                  justConnected={integration.id === connectedIntegrationId}
                  onConnectedShown={onConnectedShown}
                  onGone={announce}
                />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function SectionStatusText({ kind }: { kind: SectionStatus }) {
  switch (kind) {
    case "removed":
      return <Trans>OAuth integration removed.</Trans>;
    case "revocation":
      return (
        <Trans>
          The OAuth integration was removed, but some provider revocations
          failed. Revoke access in the provider’s settings if needed.
        </Trans>
      );
    case "missing":
      return (
        <Trans>
          This OAuth integration no longer exists. The list shows the current
          integrations.
        </Trans>
      );
  }
}

type Feedback =
  | "connected"
  | "approved"
  | "rejected"
  | "disabled"
  | "copied"
  | "copyFailed"
  | "disconnected"
  | "accountRevocation"
  | "accountMissing"
  | "changed"
  | "notReady"
  | "error";

const errorFeedback = new Set<Feedback>([
  "copyFailed",
  "accountRevocation",
  "changed",
  "notReady",
  "error",
]);

function OAuthIntegration({
  integration,
  redirectUri,
  justConnected,
  onConnectedShown,
  onGone,
}: {
  integration: OAuthIntegrationDto;
  redirectUri: string;
  justConnected: boolean;
  onConnectedShown: (() => void) | undefined;
  onGone: (kind: SectionStatus) => void;
}) {
  const { t } = useLinguiMacro();
  const queryClient = useQueryClient();
  const description = integration.description;
  const [feedback, setFeedback] = useState<Feedback | null>(
    justConnected ? "connected" : null,
  );
  const id = useId();
  const headingId = `${id}-heading`;
  const readinessId = `${id}-readiness`;
  const articleRef = useRef<HTMLElement>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);

  const connectedShown = useEffectEvent(() => {
    onConnectedShown?.();
  });

  useEffect(() => {
    if (!justConnected) return;
    articleRef.current?.scrollIntoView({ block: "start" });
    feedbackRef.current?.focus({ preventScroll: true });
    connectedShown();
  }, [justConnected]);

  function showFeedback(next: Feedback) {
    flushSync(() => {
      setFeedback(next);
    });
    feedbackRef.current?.focus();
  }

  async function perform(
    action: "approve" | "reject" | "disable" | "connect" | "remove",
  ) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setFeedback(null);
    const target = { id: integration.id, revision: integration.revision };
    try {
      if (action === "connect") {
        const { url } = await client.oauth.startConnect({
          integrationId: integration.id,
        });
        window.location.assign(url);
        return;
      }
      if (action === "remove") {
        const output = await client.oauth.removeIntegration(target);
        await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
        onGone(output.revocationFailed ? "revocation" : "removed");
        return;
      }
      if (action === "approve") {
        await client.oauth.approve(target);
        showFeedback("approved");
      } else if (action === "reject") {
        await client.oauth.reject(target);
        showFeedback("rejected");
      } else {
        await client.oauth.disableReveal(target);
        showFeedback("disabled");
      }
      await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
    } catch (error) {
      const code = oauthErrorCode(error);
      await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
      if (code === "OAUTH_NOT_FOUND") onGone("missing");
      else {
        showFeedback(
          code === "OAUTH_CHANGED"
            ? "changed"
            : code === "OAUTH_NOT_READY"
              ? "notReady"
              : "error",
        );
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function copyRedirectUri() {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setFeedback("copied");
    } catch {
      setFeedback("copyFailed");
    }
  }

  function onAccountOutcome(outcome: OAuthAccountOutcome) {
    showFeedback(
      outcome === "disconnected"
        ? "disconnected"
        : outcome === "revocation"
          ? "accountRevocation"
          : "accountMissing",
    );
  }

  const active = integration.activeConfiguration;
  const needsSecret =
    active !== null &&
    active.clientAuth !== "none" &&
    !integration.clientSecretSet;
  const readiness =
    active === null
      ? "approval"
      : integration.clientId === null
        ? "client"
        : needsSecret
          ? "secret"
          : null;

  return (
    <article
      ref={articleRef}
      id={`oauth-${integration.id}`}
      aria-labelledby={headingId}
      className="flex scroll-mt-4 flex-col gap-5 rounded-lg border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={headingId} className="text-base font-semibold break-words">
          {integration.description}
        </h3>
        <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs break-all text-foreground">
          {integration.key}
        </code>
      </div>

      <section
        className="flex flex-col gap-2"
        aria-labelledby={`${id}-redirect`}
      >
        <h4 id={`${id}-redirect`} className="font-medium">
          <Trans>Client registration</Trans>
        </h4>
        <p className="text-sm text-pretty text-muted-foreground">
          <Trans>
            Register this exact redirect URI with the OAuth service.
          </Trans>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 rounded-md bg-muted p-2 font-mono text-xs break-all">
            {redirectUri}
          </code>
          <Button
            type="button"
            variant="outline"
            onClick={() => void copyRedirectUri()}
          >
            <Trans>Copy redirect URI</Trans>
          </Button>
        </div>
        <OAuthClientForm integration={integration} />
      </section>

      <section className="flex flex-col gap-3" aria-labelledby={`${id}-scopes`}>
        <h4 id={`${id}-scopes`} className="font-medium">
          <Trans>Requested scopes</Trans>
        </h4>
        <p className="text-sm break-words">
          {integration.scopes.length === 0 ? (
            <Trans>None</Trans>
          ) : (
            integration.scopes.join(", ")
          )}
        </p>
      </section>

      {active === null ? null : (
        <>
          {active.apiHosts.some((host) => host.startsWith("*.")) ? (
            <WildcardHostWarning />
          ) : null}
          {active.allowReveal ? (
            <div className="flex flex-col items-start gap-3">
              <OAuthRevealWarning />
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                focusableWhenDisabled
                onClick={() => void perform("disable")}
              >
                <Trans>Disable reveal access</Trans>
              </Button>
            </div>
          ) : null}
          <details className="rounded-lg border p-4">
            <summary className="cursor-pointer font-medium">
              <Trans>Approved configuration</Trans>
            </summary>
            <div className="mt-4">
              <OAuthConfigurationDetails configuration={active} />
            </div>
          </details>
        </>
      )}

      {integration.pendingConfiguration === null ? null : (
        <OAuthConfigurationChange
          active={active}
          pending={integration.pendingConfiguration}
          accountCount={integration.accounts.length}
          clientSecretSet={integration.clientSecretSet}
          isPending={pending}
          onApprove={() => void perform("approve")}
          onReject={() => void perform("reject")}
        />
      )}

      <section
        className="flex flex-col gap-3"
        aria-labelledby={`${id}-accounts`}
      >
        <h4 id={`${id}-accounts`} className="font-medium">
          <Trans>Linked accounts</Trans>
        </h4>
        <div className="flex flex-col items-start gap-2">
          <Button
            type="button"
            disabled={readiness !== null}
            focusableWhenDisabled={readiness !== null || pending}
            aria-describedby={readiness === null ? undefined : readinessId}
            isPending={pending}
            onClick={() => void perform("connect")}
          >
            <Trans>Connect account</Trans>
          </Button>
          {readiness === null ? null : (
            <p id={readinessId} className="text-sm text-muted-foreground">
              {readiness === "approval" ? (
                <Trans>
                  Approve the configuration before connecting an account.
                </Trans>
              ) : readiness === "client" ? (
                <Trans>Save the client ID before connecting an account.</Trans>
              ) : (
                <Trans>
                  Save the client secret before connecting an account.
                </Trans>
              )}
            </p>
          )}
        </div>
        {integration.accounts.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>No accounts are linked.</Trans>
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {integration.accounts.map((account) => (
              <li key={account.id}>
                <OAuthAccount
                  account={account}
                  integrationId={integration.id}
                  onOutcome={onAccountOutcome}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        trigger={<Button type="button" variant="outline" />}
        triggerLabel={t`Remove OAuth integration`}
        title={t`Remove ${description}?`}
        confirmLabel={t`Remove OAuth integration`}
        onConfirm={() => void perform("remove")}
      >
        <Trans>
          This deletes all local client credentials and account tokens. The app
          attempts provider revocation for each account, which can also affect
          other links that use the same service or client grant.
        </Trans>
      </ConfirmDialog>

      <p
        ref={feedbackRef}
        tabIndex={-1}
        role="status"
        className={
          feedback !== null && errorFeedback.has(feedback)
            ? "text-sm text-destructive outline-none"
            : "text-sm text-muted-foreground outline-none"
        }
      >
        <IntegrationFeedbackText feedback={feedback} />
      </p>
    </article>
  );
}

function IntegrationFeedbackText({ feedback }: { feedback: Feedback | null }) {
  switch (feedback) {
    case null:
      return null;
    case "connected":
      return <Trans>Account connected.</Trans>;
    case "approved":
      return <Trans>Configuration approved.</Trans>;
    case "rejected":
      return <Trans>Configuration rejected.</Trans>;
    case "disabled":
      return <Trans>Reveal access disabled.</Trans>;
    case "copied":
      return <Trans>Redirect URI copied.</Trans>;
    case "copyFailed":
      return (
        <Trans>
          Could not copy the redirect URI. Select it and copy it manually.
        </Trans>
      );
    case "disconnected":
      return <Trans>Account disconnected.</Trans>;
    case "accountRevocation":
      return (
        <Trans>
          The account was disconnected, but provider revocation failed. Revoke
          access in the provider’s settings if needed.
        </Trans>
      );
    case "accountMissing":
      return (
        <Trans>
          This account no longer exists. The list shows the current accounts.
        </Trans>
      );
    case "changed":
      return (
        <Trans>
          This OAuth integration changed while you were reviewing it. Check it
          again and retry.
        </Trans>
      );
    case "notReady":
      return (
        <Trans>
          Finish the client registration before you connect an account.
        </Trans>
      );
    case "error":
      return <Trans>Could not update the OAuth integration. Try again.</Trans>;
  }
}
