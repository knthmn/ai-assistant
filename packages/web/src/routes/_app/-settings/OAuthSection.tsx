import {
  Plural,
  Trans,
  useLingui as useLinguiMacro,
} from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { CopyableValue } from "@/components/layout/copyable-value";
import { Disclosure } from "@/components/layout/item";
import { ItemSubheading } from "@/components/layout/section";
import {
  EmptyState,
  LoadState,
  StatusMessage,
} from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import { FieldHelp } from "@/components/ui/field";
import type { OAuthIntegrationDto } from "@/definitions/oauth.defn";
import { useIsNativeApp } from "@/lib/nativeApp";
import { oauthErrorCode, oauthQueryKey } from "@/lib/oauthQuery";
import { client } from "@/lib/orpc";

import type { Review } from "./ApprovalList";
import { ConfirmDialog } from "./ConfirmDialog";
import { OAuthAccount, type OAuthAccountOutcome } from "./OAuthAccount";
import { OAuthClientForm } from "./OAuthClientForm";
import {
  OAuthServiceIdentity,
  OAuthConfigurationDetails,
  OAuthRevealWarning,
  ScopeList,
} from "./OAuthConfiguration";
import { SettingsDialog, Attention, Part, Facts } from "./SettingsDialog";
import {
  SettingsList,
  SettingsRow,
  SettingsSection,
  RowText,
} from "./SettingsList";
import {
  accountNeedsAttention,
  servicesQuery,
  needsSetup,
  clientNeedsSecret,
} from "./settingsQueries";
import { WildcardHostWarning } from "./SettingsWarning";

type SectionStatus = "failed" | "removed" | "revocation" | "missing";
export function OAuthSection({
  connectedIntegrationId,
  onConnectedShown,
  onReview,
}: {
  connectedIntegrationId?: string | undefined;
  onConnectedShown?: () => void;
  onReview: (request: Review) => void;
}) {
  const { t } = useLinguiMacro();
  const oauth = useQuery(servicesQuery);
  const data = oauth.data;
  const [status, setStatus] = useState<SectionStatus | null>(null);
  const [opened, setOpened] = useState<{
    id: string;
    connected: boolean;
  } | null>(() =>
    connectedIntegrationId
      ? { id: connectedIntegrationId, connected: true }
      : null,
  );
  const [remove, setRemove] = useState<OAuthIntegrationDto | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const cache = useQueryClient();
  const nativeApp = useIsNativeApp();
  const selected = data?.integrations.find((i) => i.id === opened?.id);
  const connected = data?.integrations.find(
    (i) => i.id === connectedIntegrationId,
  );
  const showConnected = useEffectEvent(() => {
    if (connected) {
      onConnectedShown?.();
    }
  });
  useEffect(() => {
    showConnected();
  }, [connected?.id]);
  const removalName = remove?.description;
  const deletion = useMutation({
    mutationFn: async ({ id, revision }: OAuthIntegrationDto) => {
      const output = await client.oauth.removeIntegration({ id, revision });
      return output.revocationFailed ? "revocation" : "removed";
    },
    onSuccess: (result, item) => {
      announce(result, item.id);
    },
    onError: (error, item) => {
      if (oauthErrorCode(error) === "OAUTH_NOT_FOUND")
        announce("missing", item.id);
      else announce("failed", item.id);
    },
  });
  function announce(kind: SectionStatus, id: string) {
    flushSync(() => {
      setStatus(kind);
      setOpened((current) => (current?.id === id ? null : current));
    });
    if (!opened || opened.id === id) statusRef.current?.focus();
    void cache.invalidateQueries({ queryKey: oauthQueryKey });
  }
  const entries = data?.integrations.toSorted(
    (a, b) =>
      Number(needsSetup(b)) - Number(needsSetup(a)) ||
      Number(!!b.pendingConfiguration) - Number(!!a.pendingConfiguration),
  );
  return (
    <SettingsSection title={t`OAuth services`}>
      {nativeApp && (
        <FieldHelp>
          <Trans>
            The app cannot connect accounts. Open this page in a browser to
            connect or reconnect an account.
          </Trans>
        </FieldHelp>
      )}
      <StatusMessage
        ref={statusRef}
        tone={
          status === "revocation" || status === "failed" ? "error" : "muted"
        }
      >
        {status && <SectionStatusText kind={status} />}
      </StatusMessage>
      {(!entries || oauth.isError) && (
        <LoadState
          failed={oauth.isError}
          retrying={oauth.isFetching}
          onRetry={() => void oauth.refetch()}
          loading={<Trans>Loading OAuth accounts…</Trans>}
          error={<Trans>Could not load OAuth accounts. Try again.</Trans>}
        />
      )}
      {entries &&
        (entries.length === 0 ? (
          <EmptyState>
            <Trans>
              No OAuth services. Ask the assistant to set up access to a
              service.
            </Trans>
          </EmptyState>
        ) : (
          <SettingsList
            items={entries}
            find={t`Find a service`}
            text={(i) =>
              [
                i.description,
                i.key,
                ...i.accounts.flatMap((a) => [a.name, a.ref]),
              ].join(" ")
            }
            filter={{ label: t`With problems`, matches: needsSetup }}
          >
            {(integration) => {
              const name = integration.description;
              const accounts = integration.accounts;
              const first = accounts[0]?.name || t`Unnamed account`;
              const more = accounts.length - 1;
              const open = () => {
                setOpened({ id: integration.id, connected: false });
                setStatus(null);
              };
              const problems = accounts.filter(accountNeedsAttention).length;
              return (
                <SettingsRow
                  key={integration.id}
                  name={name}
                  onOpen={open}
                  action={
                    accounts.length === 1 &&
                    accounts[0]?.status === "reconnect" &&
                    !nativeApp ? (
                      <Button
                        variant="outline"
                        aria-label={t`Reconnect ${name}`}
                        className="pointer-coarse:h-11"
                        onClick={open}
                      >
                        <Trans>Reconnect</Trans>
                      </Button>
                    ) : null
                  }
                  menuItems={[
                    {
                      label: t`Remove service`,
                      disabled: deletion.isPending,
                      destructive: true,
                      onClick: () => {
                        setRemove(integration);
                      },
                    },
                  ]}
                >
                  <RowText>
                    {accounts.length === 0
                      ? t`No accounts`
                      : more === 0
                        ? first
                        : t`${first} and ${more} more`}
                  </RowText>
                  {integration.pendingConfiguration && (
                    <Attention>
                      <Trans>Needs approval</Trans>
                    </Attention>
                  )}
                  {integration.activeConfiguration &&
                    (integration.clientId === null ? (
                      <Attention>
                        <Trans>Needs client ID</Trans>
                      </Attention>
                    ) : clientNeedsSecret(integration) ? (
                      <Attention>
                        <Trans>Needs client secret</Trans>
                      </Attention>
                    ) : problems > 0 ? (
                      <Attention danger>
                        <Plural
                          value={problems}
                          one="One account needs attention"
                          other="# accounts need attention"
                        />
                      </Attention>
                    ) : null)}
                </SettingsRow>
              );
            }}
          </SettingsList>
        ))}
      {opened &&
        data &&
        (selected ? (
          <OAuthIntegration
            integration={selected}
            redirectUri={data.redirectUri}
            justConnected={opened.connected}
            onClose={() => {
              setOpened(null);
            }}
            onReview={() => {
              if (selected.pendingConfiguration) {
                setOpened(null);
                onReview({
                  kind: "service",
                  item: selected,
                  pending: selected.pendingConfiguration,
                });
              }
            }}
            onGone={(kind) => {
              announce(kind, selected.id);
            }}
          />
        ) : (
          <SettingsDialog
            title={t`Service removed`}
            onClose={() => {
              setOpened(null);
            }}
          >
            <SectionStatusText kind="missing" />
          </SettingsDialog>
        ))}
      {remove && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setRemove(null);
          }}
          title={t`Remove ${removalName}?`}
          confirmLabel={t`Remove service`}
          onConfirm={() => {
            if (!deletion.isPending) deletion.mutate(remove);
          }}
        >
          <OAuthServiceIdentity integration={remove} />
          <Trans>
            This deletes all local client credentials and account tokens. The
            app attempts provider revocation for each account, which can also
            affect other links that use the same service or client grant.
          </Trans>
        </ConfirmDialog>
      )}
    </SettingsSection>
  );
}
function SectionStatusText({ kind }: { kind: SectionStatus }) {
  switch (kind) {
    case "failed":
      return (
        <Trans>
          Could not remove the service. Check its settings and try again.
        </Trans>
      );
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
  | "saved"
  | "cleared"
  | "connected"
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
  onClose,
  onReview,
  onGone,
}: {
  integration: OAuthIntegrationDto;
  redirectUri: string;
  justConnected: boolean;
  onClose: () => void;
  onReview: () => void;
  onGone: (kind: SectionStatus) => void;
}) {
  const { t } = useLinguiMacro();
  const queryClient = useQueryClient();
  const description = integration.description;
  const accountCount = integration.accounts.length;
  const [feedback, setFeedback] = useState<Feedback | null>(
    justConnected ? "connected" : null,
  );
  const id = useId();

  const readinessId = `${id}-readiness`;
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [clientEdit, setClientEdit] = useState<OAuthIntegrationDto | null>(
    null,
  );
  useEffect(() => {
    if (justConnected) feedbackRef.current?.focus();
  }, [justConnected]);

  function showFeedback(next: Feedback) {
    flushSync(() => {
      setFeedback(next);
    });
    feedbackRef.current?.focus();
  }

  async function perform(action: "disable" | "connect") {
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
      await client.oauth.disableReveal(target);
      showFeedback("disabled");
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

  return (
    <SettingsDialog
      initialFocus={justConnected ? feedbackRef : undefined}
      title={description}
      wide
      onClose={onClose}
      busy={pending}
    >
      <StatusMessage ref={feedbackRef} tone={isError ? "error" : "muted"}>
        <IntegrationFeedbackText feedback={feedback} />
      </StatusMessage>
      {integration.pendingConfiguration && (
        <div className="flex items-center justify-between gap-2">
          <Attention>
            <Trans>A change waits for your review.</Trans>
          </Attention>
          <Button variant="outline" onClick={onReview}>
            <Trans>Review</Trans>
          </Button>
        </div>
      )}
      <section
        className="flex flex-col gap-3"
        aria-labelledby={`${id}-accounts`}
      >
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3">
            <ItemSubheading level={3} id={`${id}-accounts`}>
              <Trans>Accounts ({accountCount})</Trans>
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
          <ul className="flex flex-col divide-y border-y">
            {integration.accounts.map((account) => (
              <li key={account.id} className="py-3">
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

      <Part title={t`Client`}>
        <Facts
          rows={[
            [
              t`Client ID`,
              <code key="client" className="text-xs">
                {integration.clientId ?? t`Not set`}
              </code>,
            ],
            [
              t`Client secret`,
              integration.clientSecretSet ? t`Saved` : t`Not set`,
            ],
            [
              t`Redirect URI`,
              <CopyableValue
                key="redirect"
                value={redirectUri}
                copyLabel={t`Copy redirect URI`}
                onCopy={() => void copyRedirectUri()}
              />,
            ],
          ]}
        />
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setClientEdit(integration);
            }}
          >
            <Trans>Edit client</Trans>
          </Button>
        </div>
        {clientEdit && (
          <OAuthClientForm
            statusRef={feedbackRef}
            integration={clientEdit}
            onClose={() => {
              setClientEdit(null);
            }}
            onDone={(kind) => {
              setClientEdit(null);
              showFeedback(kind);
            }}
          />
        )}
      </Part>
      <Part title={t`Access`}>
        <Facts
          rows={[[t`Key`, <code key="service">{integration.key}</code>]]}
        />
        {active && (
          <>
            <OAuthConfigurationDetails
              configuration={active}
              only={["apiHosts"]}
            />
            {active.apiHosts.some((host) => host.startsWith("*.")) && (
              <WildcardHostWarning />
            )}
            {active.allowReveal ? (
              <>
                <OAuthRevealWarning />
                <div>
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => void perform("disable")}
                  >
                    <Trans>Stop commands from reading it</Trans>
                  </Button>
                </div>
              </>
            ) : (
              <p>
                <Trans>Commands see a placeholder, not the access token.</Trans>
              </p>
            )}
          </>
        )}
        <Disclosure
          summary={
            <Plural
              value={integration.scopes.length}
              one="Asks for # permission"
              other="Asks for # permissions"
            />
          }
        >
          <ScopeList scopes={integration.scopes} label={t`Requested scopes`} />
        </Disclosure>
        {active && (
          <Disclosure summary={<Trans>All approved settings</Trans>}>
            <OAuthConfigurationDetails configuration={active} />
          </Disclosure>
        )}
      </Part>
    </SettingsDialog>
  );
}

function IntegrationFeedbackText({ feedback }: { feedback: Feedback | null }) {
  switch (feedback) {
    case null:
      return null;
    case "connected":
      return <Trans>Account connected.</Trans>;
    case "saved":
      return <Trans>Client settings saved.</Trans>;
    case "cleared":
      return <Trans>Client secret cleared.</Trans>;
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
