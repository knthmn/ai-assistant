import {
  Plural,
  Trans,
  useLingui as useLinguiMacro,
} from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { CopyableValue } from "@/components/layout/copyable-value";
import {
  CollapsibleItem,
  Disclosure,
  ItemMenu,
  useItemMenu,
} from "@/components/layout/item";
import {
  ItemList,
  ItemSubheading,
  PageSection,
} from "@/components/layout/section";
import {
  EmptyState,
  LoadState,
  StatusMessage,
} from "@/components/layout/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldHelp } from "@/components/ui/field";
import { MenuItem, MenuSeparator } from "@/components/ui/menu";
import type { OAuthIntegrationDto } from "@/definitions/oauth.defn";
import { useIsNativeApp } from "@/lib/nativeApp";
import { oauthErrorCode, oauthQueryKey } from "@/lib/oauthQuery";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import { OAuthAccount, type OAuthAccountOutcome } from "./OAuthAccount";
import { OAuthClientForm } from "./OAuthClientForm";
import {
  OAuthConfigurationChange,
  OAuthConfigurationDetails,
  OAuthRevealWarning,
  ScopeList,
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
  const statusRef = useRef<HTMLParagraphElement>(null);
  const nativeApp = useIsNativeApp();

  function announce(kind: SectionStatus) {
    flushSync(() => {
      setStatus((current) => ({ key: current.key + 1, kind }));
    });
    statusRef.current?.focus();
  }

  return (
    <PageSection
      title={<Trans>OAuth accounts</Trans>}
      description={
        <Trans>
          The assistant declares the OAuth services it needs. Approve each
          configuration, add the client registration, then connect your
          accounts.
        </Trans>
      }
    >
      {nativeApp ? (
        <FieldHelp>
          <Trans>
            The app cannot connect accounts. Open this page in a browser to
            connect or reconnect an account.
          </Trans>
        </FieldHelp>
      ) : null}
      <StatusMessage
        ref={statusRef}
        tone={status.kind === "revocation" ? "error" : "muted"}
      >
        {status.kind === null ? null : (
          <span key={status.key}>
            <SectionStatusText kind={status.kind} />
          </span>
        )}
      </StatusMessage>
      {oauth.data === undefined ? (
        <LoadState
          failed={oauth.isError && !oauth.isFetching}
          onRetry={() => void oauth.refetch()}
          loading={<Trans>Loading OAuth accounts…</Trans>}
          error={<Trans>Could not load OAuth accounts. Try again.</Trans>}
        />
      ) : oauth.data.integrations.length === 0 ? (
        <EmptyState>
          <Trans>
            No OAuth integrations. Ask the assistant to set up access to a
            service, then approve its configuration here.
          </Trans>
        </EmptyState>
      ) : (
        <ItemList>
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
        </ItemList>
      )}
    </PageSection>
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
      return <Trans>This OAuth integration no longer exists.</Trans>;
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
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const busy = useRef(false);
  const menu = useItemMenu();
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [pending, setPending] = useState(false);

  const connectedShown = useEffectEvent(() => {
    onConnectedShown?.();
  });

  useEffect(() => {
    if (!justConnected) return;
    document
      .getElementById(`oauth-${integration.id}`)
      ?.scrollIntoView({ block: "start" });
    feedbackRef.current?.focus({ preventScroll: true });
    connectedShown();
  }, [justConnected, integration.id]);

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
  const needsSecret = clientNeedsSecret(integration);
  const nativeApp = useIsNativeApp();
  const readiness =
    active === null
      ? "approval"
      : integration.clientId === null
        ? "client"
        : needsSecret
          ? "secret"
          : null;

  const isError = feedback !== null && errorFeedback.has(feedback);

  const revealEnabled = active?.allowReveal === true;

  return (
    <CollapsibleItem
      id={`oauth-${integration.id}`}
      titleId={headingId}
      title={integration.description}
      badge={
        <Badge variant="code" render={<code />}>
          {integration.key}
        </Badge>
      }
      status={<IntegrationStatus integration={integration} />}
      attention={
        justConnected || feedback !== null || needsAttention(integration)
      }
      menu={
        <ItemMenu label={t`Actions for ${description}`} control={menu}>
          {revealEnabled ? (
            <>
              <MenuItem
                disabled={pending}
                onClick={() => {
                  menu.focusOnClose("none");
                  void perform("disable");
                }}
              >
                <Trans>Disable reveal access</Trans>
              </MenuItem>
              <MenuSeparator />
            </>
          ) : null}
          <MenuItem
            variant="destructive"
            onClick={() => {
              setConfirmingRemove(true);
            }}
          >
            <Trans>Remove OAuth integration</Trans>
          </MenuItem>
        </ItemMenu>
      }
    >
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

      <OAuthClientForm
        integration={integration}
        redirect={
          <div className="flex flex-col gap-2">
            <FieldHelp>
              <Trans>
                Register this exact redirect URI with the OAuth service.
              </Trans>
            </FieldHelp>
            <CopyableValue
              value={redirectUri}
              copyLabel={<Trans>Copy redirect URI</Trans>}
              onCopy={() => void copyRedirectUri()}
            />
          </div>
        }
      />

      <section className="flex flex-col gap-2" aria-labelledby={`${id}-scopes`}>
        <ItemSubheading id={`${id}-scopes`}>
          <Trans>Requested scopes</Trans>
        </ItemSubheading>
        <ScopeList scopes={integration.scopes} />
      </section>

      {active === null ? null : (
        <>
          {active.apiHosts.some((host) => host.startsWith("*.")) ? (
            <WildcardHostWarning />
          ) : null}
          {active.allowReveal ? <OAuthRevealWarning /> : null}
          <Disclosure summary={<Trans>Approved configuration</Trans>}>
            <OAuthConfigurationDetails configuration={active} />
          </Disclosure>
        </>
      )}

      <section
        className="flex flex-col gap-3"
        aria-labelledby={`${id}-accounts`}
      >
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3">
            <ItemSubheading id={`${id}-accounts`}>
              <Trans>Linked accounts</Trans>
            </ItemSubheading>
            {nativeApp ? null : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={readiness !== null}
                focusableWhenDisabled={readiness !== null || pending}
                aria-describedby={readiness === null ? undefined : readinessId}
                isPending={pending}
                onClick={() => void perform("connect")}
              >
                {pending ? null : <PlusIcon aria-hidden />}
                <Trans>Connect account</Trans>
              </Button>
            )}
          </div>
          {readiness === null || nativeApp ? null : (
            <FieldHelp id={readinessId}>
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
            </FieldHelp>
          )}
        </div>
        {integration.accounts.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>No accounts are linked.</Trans>
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg bg-panel">
            {integration.accounts.map((account) => (
              <li key={account.id} className="px-3 py-3">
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

      <StatusMessage ref={feedbackRef} tone={isError ? "error" : "muted"}>
        <IntegrationFeedbackText feedback={feedback} />
      </StatusMessage>

      <ConfirmDialog
        open={confirmingRemove}
        onOpenChange={setConfirmingRemove}
        finalFocus={menu.triggerRef}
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
    </CollapsibleItem>
  );
}

function clientNeedsSecret(integration: OAuthIntegrationDto) {
  const active = integration.activeConfiguration;
  return (
    active !== null &&
    active.clientAuth !== "none" &&
    !integration.clientSecretSet
  );
}

function accountNeedsAttention(integration: OAuthIntegrationDto) {
  return integration.accounts.some(
    (account) => account.status === "reconnect" || account.needsName,
  );
}

function needsAttention(integration: OAuthIntegrationDto) {
  return (
    integration.pendingConfiguration !== null ||
    integration.clientId === null ||
    clientNeedsSecret(integration) ||
    accountNeedsAttention(integration)
  );
}

function IntegrationStatus({
  integration,
}: {
  integration: OAuthIntegrationDto;
}) {
  if (integration.pendingConfiguration !== null) {
    return (
      <Badge variant="warning">
        {integration.activeConfiguration === null ? (
          <Trans>Needs approval</Trans>
        ) : (
          <Trans>Change requested</Trans>
        )}
      </Badge>
    );
  }
  if (integration.clientId === null) {
    return (
      <Badge variant="warning">
        <Trans>Needs client ID</Trans>
      </Badge>
    );
  }
  if (clientNeedsSecret(integration)) {
    return (
      <Badge variant="warning">
        <Trans>Needs client secret</Trans>
      </Badge>
    );
  }
  if (accountNeedsAttention(integration)) {
    return (
      <Badge variant="warning">
        <Trans>Account needs attention</Trans>
      </Badge>
    );
  }
  return (
    <Badge variant="muted">
      <Plural
        value={integration.accounts.length}
        _0="No accounts"
        one="# account"
        other="# accounts"
      />
    </Badge>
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
      return <Trans>This account no longer exists.</Trans>;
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
