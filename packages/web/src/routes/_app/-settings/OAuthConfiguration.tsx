import { Plural, Trans } from "@lingui/react/macro";
import { cn } from "cn";
import type { ReactNode } from "react";

import { Disclosure } from "@/components/layout/item";
import {
  changesOAuthCredentials,
  changesOAuthIdentity,
  type OAuthIntegrationDto,
  oauthConfigurationEqual,
  OAuthConfiguration,
} from "@/definitions/oauth.defn";

import { Attention, Part } from "./SettingsDialog";
import { WildcardHostWarning } from "./SettingsWarning";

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
  active: OAuthConfiguration | null,
  pending: OAuthConfiguration,
) {
  if (pending.clientAuth === "none") return [];
  const known = new Set(
    !active || active.clientAuth === "none"
      ? []
      : [
          hostOf(active.tokenEndpoint),
          hostOf(active.revocationEndpoint),
        ].filter((host) => host !== null),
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

export function ScopeList({
  scopes,
  labelledBy,
  label,
  className,
}: {
  scopes: readonly string[];
  labelledBy?: string;
  label?: string;
  className?: string;
}) {
  if (scopes.length === 0) {
    return (
      <p className={cn("text-sm text-muted-foreground", className)}>
        <Trans>None</Trans>
      </p>
    );
  }
  return (
    <ul
      aria-labelledby={labelledBy}
      aria-label={label}
      className={cn("flex flex-col font-mono text-xs break-all", className)}
    >
      {scopes.map((scope) => (
        <li key={scope}>{scope}</li>
      ))}
    </ul>
  );
}

function DisplayValue({
  name,
  value,
}: {
  name: keyof OAuthConfiguration;
  value: unknown;
}) {
  if (name === "protocolScopes" && Array.isArray(value)) {
    return <ScopeList scopes={value as string[]} />;
  }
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

const keyFields: (keyof OAuthConfiguration)[] = [
  "authorizationEndpoint",
  "tokenEndpoint",
  "apiHosts",
  "allowReveal",
];

export function OAuthConfigurationDetails({
  configuration,
  only = fields,
}: {
  configuration: OAuthConfiguration;
  only?: (keyof OAuthConfiguration)[];
}) {
  return (
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(10rem,auto)_1fr] sm:gap-y-2">
      {only.map((key) => (
        <div key={key} className="contents">
          <dt className="text-muted-foreground">
            <FieldName name={key} />
          </dt>
          <dd className="mb-2 min-w-0 font-mono text-xs break-all whitespace-pre-wrap sm:mb-0">
            <DisplayValue name={key} value={configuration[key]} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function changedFields(
  active: OAuthConfiguration,
  pending: OAuthConfiguration,
) {
  return fields.filter(
    (key) => !oauthConfigurationEqual(active[key], pending[key]),
  );
}

export function OAuthServiceIdentity({
  integration,
}: {
  integration: OAuthIntegrationDto;
}) {
  const key = integration.key;
  return (
    <span className="flex flex-col gap-1 wrap-anywhere">
      <span>
        <Trans>
          Service key: <code>{key}</code>
        </Trans>
      </span>
      {integration.accounts.map(({ id, name, ref }) => (
        <span key={id}>
          {name} <code>{ref}</code>
        </span>
      ))}
    </span>
  );
}

export function OAuthConfigurationChange({
  integration,
  pending,
}: {
  integration: OAuthIntegrationDto;
  pending: OAuthConfiguration;
}) {
  const { activeConfiguration: active, scopes, clientSecretSet } = integration;
  const accountCount = integration.accounts.length;
  const changes = active ? changedFields(active, pending) : [];
  const secretHosts = clientSecretSet ? newSecretHosts(active, pending) : [];
  const secretHostList = secretHosts.join(", ");
  const settingsCount = fields.length - keyFields.length;
  return (
    <>
      <Part title={<Trans>If you approve</Trans>}>
        {pending.allowReveal && <OAuthRevealWarning />}
        {active !== null &&
          accountCount > 0 &&
          changesOAuthCredentials(active, pending) && (
            <Attention danger>
              <Plural
                value={accountCount}
                one="Approving this change disconnects the linked account. It must reconnect before the assistant can use it again."
                other="Approving this change disconnects all # linked accounts. Each account must reconnect before the assistant can use it again."
              />
            </Attention>
          )}
        {active &&
          accountCount > 0 &&
          changesOAuthIdentity(active, pending) && (
            <Attention>
              <Trans>Account identities are reset.</Trans>
            </Attention>
          )}
        {secretHosts.length > 0 && (
          <Attention>
            <Trans>
              Approving this change sends the saved client secret to{" "}
              {secretHostList}. Check that this host belongs to the service.
            </Trans>
          </Attention>
        )}
        {pending.apiHosts.some((host) => host.startsWith("*.")) && (
          <WildcardHostWarning />
        )}
        {active === null ? (
          <Trans>Save the client registration, then connect an account.</Trans>
        ) : (
          <Trans>The current settings stay active until you approve.</Trans>
        )}
      </Part>
      <OAuthServiceIdentity integration={integration} />
      {active === null ? (
        <OAuthConfigurationDetails configuration={pending} only={keyFields} />
      ) : (
        <Part title={<Trans>Changes</Trans>}>
          <dl className="flex flex-col divide-y border-y">
            {changes.map((key) => (
              <div
                key={key}
                className="grid gap-x-4 gap-y-1 py-3 sm:grid-cols-2"
              >
                <dt className="font-medium sm:col-span-2">
                  <FieldName name={key} />
                </dt>
                <dd className="min-w-0 text-muted-foreground">
                  <Trans>Now</Trans>
                  <div className="font-mono text-xs/5 break-all whitespace-pre-wrap">
                    <DisplayValue name={key} value={active[key]} />
                  </div>
                </dd>
                <dd className="min-w-0">
                  <Trans>New</Trans>
                  <div className="font-mono text-xs/5 break-all whitespace-pre-wrap">
                    <DisplayValue name={key} value={pending[key]} />
                  </div>
                </dd>
              </div>
            ))}
          </dl>
          {!changes.includes("apiHosts") && (
            <OAuthConfigurationDetails
              configuration={pending}
              only={["apiHosts"]}
            />
          )}
        </Part>
      )}
      <div>
        <Disclosure
          summary={
            <Plural
              value={scopes.length}
              one="Asks for # permission"
              other="Asks for # permissions"
            />
          }
        >
          <ScopeList scopes={scopes} />
        </Disclosure>
        <Disclosure
          summary={
            active === null ? (
              <Plural
                value={settingsCount}
                one="# setting"
                other="# settings"
              />
            ) : (
              <Trans>All proposed settings</Trans>
            )
          }
        >
          <OAuthConfigurationDetails
            configuration={pending}
            only={
              active === null
                ? fields.filter((key) => !keyFields.includes(key))
                : fields
            }
          />
        </Disclosure>
      </div>
    </>
  );
}

export function OAuthRevealWarning() {
  return (
    <Attention danger>
      <Trans>
        Commands on the assistant’s machine can read the access token and send
        it anywhere. The API hosts do not limit it, and the app cannot take
        copies back.
      </Trans>
    </Attention>
  );
}
