import { Plural, Trans } from "@lingui/react/macro";
import { type ReactNode, useId } from "react";

import { Button } from "@/components/ui/button";
import {
  changesOAuthCredentials,
  oauthConfigurationEqual,
  OAuthConfiguration,
} from "@/definitions/oauth.defn";

import { WarningNote, WildcardHostWarning } from "./SettingsWarning";

const fields = Object.keys(
  OAuthConfiguration.shape,
) as (keyof OAuthConfiguration)[];

function hostOf(url: string | null) {
  if (url === null) return null;
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function newSecretHosts(
  active: OAuthConfiguration,
  pending: OAuthConfiguration,
) {
  if (pending.clientAuth === "none") return [];
  const known = new Set(
    [hostOf(active.tokenEndpoint), hostOf(active.revocationEndpoint)].filter(
      (host) => host !== null,
    ),
  );
  const proposed = [
    hostOf(pending.tokenEndpoint),
    hostOf(pending.revocationEndpoint),
  ].filter((host) => host !== null && !known.has(host));
  return [...new Set(proposed)];
}

function FieldName({ name }: { name: keyof OAuthConfiguration }) {
  const labels: Record<keyof OAuthConfiguration, ReactNode> = {
    discoveryUrl: <Trans>Discovery URL</Trans>,
    authorizationEndpoint: <Trans>Authorization endpoint</Trans>,
    tokenEndpoint: <Trans>Token endpoint</Trans>,
    revocationEndpoint: <Trans>Revocation endpoint</Trans>,
    clientAuth: <Trans>Client authentication</Trans>,
    pkce: <Trans>PKCE</Trans>,
    authorizationParams: <Trans>Authorization parameters</Trans>,
    codeParams: <Trans>Code exchange parameters</Trans>,
    refreshParams: <Trans>Refresh parameters</Trans>,
    requestFormat: <Trans>Token request format</Trans>,
    headers: <Trans>Token request headers</Trans>,
    scopeSeparator: <Trans>Scope request separator</Trans>,
    protocolScopes: <Trans>Protocol scopes</Trans>,
    scopeResponseSeparator: <Trans>Scope response separator</Trans>,
    scopeNormalization: <Trans>Scope normalization</Trans>,
    tokenResponse: <Trans>Token response mapping</Trans>,
    reconnectErrors: <Trans>Error codes that require reconnect</Trans>,
    lifetime: <Trans>Token lifetime</Trans>,
    identity: <Trans>Identity verification</Trans>,
    apiHosts: <Trans>API hosts</Trans>,
    allowReveal: <Trans>Reveal access</Trans>,
  };
  return labels[name];
}

function DisplayValue({ value }: { value: unknown }) {
  if (value === null) return <Trans>Not configured</Trans>;
  if (typeof value === "boolean") {
    return value ? <Trans>Enabled</Trans> : <Trans>Disabled</Trans>;
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? <Trans>None</Trans> : value.join(", ");
  }
  if (typeof value === "string" || typeof value === "number") return value;
  return JSON.stringify(value, null, 2);
}

export function OAuthConfigurationDetails({
  configuration,
}: {
  configuration: OAuthConfiguration;
}) {
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-[minmax(10rem,auto)_1fr]">
      {fields.map((key) => (
        <div key={key} className="contents">
          <dt className="text-muted-foreground">
            <FieldName name={key} />
          </dt>
          <dd className="min-w-0 font-mono text-xs break-all whitespace-pre-wrap">
            <DisplayValue value={configuration[key]} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function OAuthConfigurationChange({
  active,
  pending,
  accountCount,
  clientSecretSet,
  isPending,
  onApprove,
  onReject,
}: {
  active: OAuthConfiguration | null;
  pending: OAuthConfiguration;
  accountCount: number;
  clientSecretSet: boolean;
  isPending: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const headingId = useId();
  const changes = fields.filter(
    (key) =>
      active === null || !oauthConfigurationEqual(active[key], pending[key]),
  );
  const enablesReveal = pending.allowReveal && !active?.allowReveal;
  const wildcard = pending.apiHosts.some((host) => host.startsWith("*."));
  const disconnects =
    active !== null &&
    accountCount > 0 &&
    changesOAuthCredentials(active, pending);
  const secretHosts =
    active !== null && clientSecretSet ? newSecretHosts(active, pending) : [];
  const secretHostList = secretHosts.join(", ");

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-4 rounded-lg border border-primary/40 p-4"
    >
      <h4 id={headingId} className="font-medium text-balance">
        <Trans>
          The assistant asks you to approve this OAuth configuration
        </Trans>
      </h4>
      <p className="text-sm text-pretty text-muted-foreground">
        {active === null ? (
          <Trans>
            The integration cannot connect accounts until you approve it.
          </Trans>
        ) : (
          <Trans>
            The current configuration stays active until you approve this
            change. Some changes disconnect existing access and require each
            account to reconnect.
          </Trans>
        )}
      </p>
      <dl className="flex flex-col gap-4 text-sm">
        {changes.map((key) => (
          <div
            key={key}
            className="grid gap-1 sm:grid-cols-[minmax(10rem,auto)_1fr]"
          >
            <dt className="font-medium">
              <FieldName name={key} />
            </dt>
            <dd className="min-w-0">
              {active === null ? null : (
                <p className="font-mono text-xs break-all whitespace-pre-wrap text-muted-foreground">
                  <Trans>Current:</Trans> <DisplayValue value={active[key]} />
                </p>
              )}
              <p className="font-mono text-xs break-all whitespace-pre-wrap">
                <Trans>Proposed:</Trans> <DisplayValue value={pending[key]} />
              </p>
            </dd>
          </div>
        ))}
      </dl>
      {disconnects ? (
        <WarningNote>
          <Plural
            value={accountCount}
            one="Approving this change disconnects the linked account. It must reconnect before the assistant can use it again."
            other="Approving this change disconnects all # linked accounts. Each account must reconnect before the assistant can use it again."
          />
        </WarningNote>
      ) : null}
      {secretHosts.length > 0 ? (
        <WarningNote>
          <Trans>
            Approving this change sends the saved client secret to{" "}
            {secretHostList}. Check that this host belongs to the service.
          </Trans>
        </WarningNote>
      ) : null}
      {enablesReveal ? <OAuthRevealWarning /> : null}
      {wildcard ? <WildcardHostWarning /> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="button" isPending={isPending} onClick={onApprove}>
          <Trans>Approve configuration</Trans>
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={isPending}
          focusableWhenDisabled
          onClick={onReject}
        >
          <Trans>Reject configuration</Trans>
        </Button>
      </div>
    </section>
  );
}

export function OAuthRevealWarning() {
  return (
    <WarningNote>
      <Trans>
        Reveal access lets commands on the assistant’s machine read a current
        access token and send it anywhere. The app cannot erase copies already
        given to programs.
      </Trans>
    </WarningNote>
  );
}
