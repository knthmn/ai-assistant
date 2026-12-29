import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { LoadState } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel, FieldHelp } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import {
  connectionProviders,
  ConnectionToken,
  defaultAccess,
  needsSignIn,
  retainsAccess,
  type ConnectionAccess,
  type ConnectionDto,
  type ConnectionProvider,
  type ConnectionActionInput,
} from "@/definitions/connection.defn";
import { useIsNativeApp } from "@/lib/nativeApp";
import { oauthErrorCode } from "@/lib/oauthQuery";
import { client } from "@/lib/orpc";

import { CopyValue, AccessFields, ClientFields } from "./ConnectionFields";
import {
  OutsideLink,
  ProviderIcon,
  providerNames,
  signsInWithBrowser,
  useProviderText,
} from "./connectionProviders";
import {
  NotionPortalLink,
  NotionSteps,
  ReplaceSteps,
  TokenField,
  type TokenProblem,
} from "./NotionFields";
import { SettingsDialog, Attention, Facts, Part } from "./SettingsDialog";
import {
  SettingsList,
  SettingsSection,
  SettingsRow,
  RowText,
} from "./SettingsList";
import {
  connectionsQuery,
  connectionProblem as problem,
} from "./settingsQueries";
const providerIcon = (provider: ConnectionProvider) => (
  <ProviderIcon
    provider={provider}
    className="mt-0.5 size-5 shrink-0 self-start"
  />
);
type Panel =
  | { kind: "create"; provider: ConnectionProvider; token?: string }
  | {
      kind: "access" | "client" | "token" | "rename" | "disconnect";
      connection: ConnectionDto;
    };
function Status({ item }: { item: ConnectionDto }) {
  const { t } = useLingui();
  if (!problem(item)) return null;
  return (
    <Attention danger={item.status !== "connected"}>
      {item.status === "reconnect"
        ? item.provider === "notion"
          ? t`Notion rejected the token.`
          : t`Sign in again to use this account.`
        : item.status === "client"
          ? t`Google rejected the client.`
          : item.missing.length === 2
            ? t`Missing mail and calendar permissions.`
            : item.missing.includes("calendar")
              ? t`Missing calendar permissions.`
              : t`Missing mail permissions.`}
    </Attention>
  );
}
function Enabled({ access }: { access: ConnectionAccess }) {
  const { t } = useLingui();
  const labels = [
    access.read && t`Read`,
    access.write && t`Change`,
    access.send && t`Send`,
    access.commands && t`Commands`,
  ].filter(Boolean);
  return (
    <span className="text-sm text-muted-foreground">
      {labels.length ? labels.join(", ") : t`All access is off`}
    </span>
  );
}
export function ConnectionsSection({
  connectedId,
  onConnectedShown,
}: {
  connectedId?: string | undefined;
  onConnectedShown?: () => void;
}) {
  const { t } = useLingui();
  const native = useIsNativeApp();
  const [selected, setOpened] = useState<
    Panel | { kind: "pending"; id: string } | null
  >(() => (connectedId ? { kind: "pending", id: connectedId } : null));
  const [status, setStatus] = useState("");
  const query = useQuery(connectionsQuery);
  const items = query.data?.connections.toSorted(
    (a, b) => Number(problem(b)) - Number(problem(a)),
  );
  const connected = items?.find(
    (x) => selected?.kind === "pending" && x.id === selected.id,
  );
  const opened: Panel | null =
    selected?.kind === "pending"
      ? connected
        ? { kind: "access", connection: connected }
        : null
      : selected;
  const show = useEffectEvent(() => {
    if (connected) {
      onConnectedShown?.();
    }
  });
  useEffect(() => {
    show();
  }, [connected?.id]);
  function open(panel: Panel) {
    setStatus("");
    setOpened(panel);
  }
  return (
    <SettingsSection
      title={t`Connections`}
      extra={
        <AddMenu
          disabled={!query.data}
          onAdd={(provider) => {
            open({ kind: "create", provider });
          }}
        />
      }
    >
      {native &&
        items?.some((c) => problem(c) && signsInWithBrowser(c.provider)) && (
          <FieldHelp>{t`Open this page in a browser to sign in again.`}</FieldHelp>
        )}
      <p role="status" className="text-sm text-muted-foreground empty:sr-only">
        {status}
      </p>
      {(!items || query.isError) && (
        <LoadState
          failed={query.isError}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
          loading={t`Loading connections…`}
          error={t`Could not load connections. Try again.`}
        />
      )}
      {items &&
        (items.length === 0 ? (
          <p className="border-y py-4 text-sm text-muted-foreground">{t`Connect Google for mail and calendar, or Notion for pages and databases.`}</p>
        ) : (
          <SettingsList
            items={items}
            find={t`Find a connection`}
            text={(c) => `${c.name} ${c.account} ${c.ref}`}
            filter={{ label: t`With problems`, matches: problem }}
          >
            {(connection) => {
              const { name, account, access, provider } = connection;
              const fix =
                connection.status === "client"
                  ? "client"
                  : signsInWithBrowser(provider)
                    ? "access"
                    : "token";
              const label =
                fix === "client"
                  ? t`Edit client`
                  : fix === "token"
                    ? t`Replace token`
                    : t`Sign in again`;
              return (
                <SettingsRow
                  key={connection.id}
                  name={name}
                  icon={providerIcon(provider)}
                  onOpen={() => {
                    open({ kind: "access", connection });
                  }}
                  menuItems={[
                    {
                      label: t`Rename`,
                      onClick: () => {
                        open({ kind: "rename", connection });
                      },
                    },
                    {
                      label: t`Disconnect`,
                      destructive: true,
                      onClick: () => {
                        open({ kind: "disconnect", connection });
                      },
                    },
                  ]}
                  action={
                    problem(connection) && (
                      <Button
                        variant="outline"
                        aria-label={t`${label}: ${name}`}
                        disabled={native && fix === "access"}
                        className="pointer-coarse:h-11"
                        onClick={() => {
                          open({
                            kind: fix,
                            connection,
                          });
                        }}
                      >
                        {label}
                      </Button>
                    )
                  }
                >
                  {account !== name && <RowText>{account}</RowText>}
                  <Enabled access={access} />
                  <Status item={connection} />
                </SettingsRow>
              );
            }}
          </SettingsList>
        ))}
      {opened && query.data && (
        <ConnectionDialog
          key={opened.kind}
          panel={opened}
          connections={query.data.connections}
          redirectUri={query.data.redirectUri}
          open={open}
          onClose={(message = "") => {
            setStatus(message);
            setOpened(null);
          }}
        />
      )}
    </SettingsSection>
  );
}

function AddMenu({
  disabled,
  onAdd,
}: {
  disabled: boolean;
  onAdd: (provider: ConnectionProvider) => void;
}) {
  const { t } = useLingui();
  const native = useIsNativeApp();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="pointer-coarse:h-11"
            disabled={disabled}
          />
        }
      >
        <PlusIcon aria-hidden />
        {t`Add connection`}
      </MenuTrigger>
      <MenuPopup>
        {connectionProviders.map((provider) => {
          const blocked = native && signsInWithBrowser(provider);
          return (
            <MenuItem
              key={provider}
              disabled={blocked}
              onClick={() => {
                onAdd(provider);
              }}
            >
              <ProviderIcon provider={provider} />
              <span className="flex flex-col">
                {providerNames[provider]}
                {blocked && (
                  <span className="text-xs">{t`Only in a browser`}</span>
                )}
              </span>
            </MenuItem>
          );
        })}
      </MenuPopup>
    </Menu>
  );
}

function ConnectionDialog({
  panel,
  connections,
  open,
  redirectUri,
  onClose,
}: {
  panel: Panel;
  connections: ConnectionDto[];
  open: (panel: Panel) => void;
  redirectUri: string;
  onClose: (message?: string) => void;
}) {
  const { t } = useLingui();
  const native = useIsNativeApp();
  const cache = useQueryClient();
  const id = useId();
  const kind = panel.kind;
  const connection = panel.kind === "create" ? undefined : panel.connection;
  const provider =
    panel.kind === "create" ? panel.provider : panel.connection.provider;
  const providerName = providerNames[provider];
  const text = useProviderText(provider);
  const icon = providerIcon(provider);
  const pasted = (panel.kind === "create" && panel.token) || "";
  const tokenInput = useRef<HTMLInputElement>(null);
  const [tokenProblem, setTokenProblem] = useState<TokenProblem | null>(null);
  const [tokenFilled, setTokenFilled] = useState(pasted !== "");
  const [access, setAccess] = useState(connection?.access ?? defaultAccess);
  const [clientId, setClientId] = useState(connection?.clientId ?? "");
  const [entered, setEntered] = useState(false);
  const [name, setName] = useState(connection?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  useEffect(() => {
    function restore(event: PageTransitionEvent) {
      if (event.persisted) {
        saving.current = false;
        setBusy(false);
        setRedirecting(false);
        void cache.invalidateQueries({ queryKey: connectionsQuery.queryKey });
      }
    }
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pageshow", restore);
    };
  }, [cache]);
  const [failedRevoke, setFailedRevoke] = useState(false);
  const secretInput = useRef<HTMLInputElement>(null);
  const dirty =
    connection && JSON.stringify(access) !== JSON.stringify(connection.access);
  const retained = !!connection && retainsAccess(connection, access);
  const adding = !!connection && needsSignIn(connection, access);
  const signIn =
    kind === "client"
      ? clientId.trim() !== connection?.clientId
      : kind === "access" && (adding || retained);
  const usesToken = !signsInWithBrowser(provider);
  const editingToken = usesToken && (kind === "create" || kind === "token");
  const editingClient = !usesToken && (kind === "create" || kind === "client");
  const disabled =
    busy ||
    (editingClient && (!entered || !clientId.trim())) ||
    (editingToken && !tokenFilled) ||
    (kind === "rename" && (!name.trim() || name.trim() === connection?.name)) ||
    (kind === "access" && !dirty && !retained) ||
    (native && (signIn || (kind === "create" && !usesToken)));
  const originalName = connection?.name;
  const title =
    kind === "create"
      ? t`Connect ${providerName}`
      : kind === "token"
        ? t`Replace token`
        : kind === "client"
          ? t`Edit client`
          : kind === "rename"
            ? t`Rename ${originalName}`
            : kind === "disconnect"
              ? t`Disconnect ${name}?`
              : name;
  function rejectToken(problem: TokenProblem) {
    setTokenProblem(problem);
    tokenInput.current?.focus();
  }
  async function submit(auth: boolean) {
    if (saving.current || (native && auth)) return;
    const credentials = () => ({
      clientId,
      clientSecret: secretInput.current?.value ?? "",
    });
    let input: ConnectionActionInput;
    const token = ConnectionToken.safeParse(tokenInput.current?.value ?? "");
    if (editingToken && !token.success) {
      rejectToken("rejected");
      return;
    }
    if (panel.kind === "create")
      input =
        panel.provider === "notion"
          ? {
              action: "connect",
              provider: panel.provider,
              token: token.data ?? "",
              access,
            }
          : {
              action: "create",
              provider: panel.provider,
              access,
              ...credentials(),
            };
    else {
      const { id, revision } = panel.connection;
      const target = { id, revision };
      switch (panel.kind) {
        case "access":
          input = { action: "access", ...target, access, signIn: auth };
          break;
        case "rename":
          input = { action: "rename", ...target, name };
          break;
        case "client":
          input = { action: "client", ...target, ...credentials() };
          break;
        case "token":
          input = { action: "token", ...target, token: token.data ?? "" };
          break;
        case "disconnect":
          input = { action: "disconnect", ...target };
          break;
      }
    }
    saving.current = true;
    setBusy(true);
    setError("");
    setTokenProblem(null);
    let redirect = false;
    try {
      const result = await client.oauth.changeConnection(input);
      if (result.url) {
        window.location.assign(result.url);
        redirect = true;
        setRedirecting(true);
        return;
      }
      if (result.revocationFailed) {
        setFailedRevoke(true);
        return;
      }
      if (result.existingId !== undefined) {
        const existing = connections.find((c) => c.id === result.existingId);
        rejectToken({
          existing: existing?.name ?? providerName,
          open: () => {
            if (existing) open({ kind: "access", connection: existing });
            else onClose();
          },
        });
        return;
      }
      onClose(
        kind === "disconnect"
          ? t`Disconnected.`
          : kind === "create"
            ? t`Connected.`
            : t`Saved.`,
      );
    } catch (error) {
      const problem =
        editingToken && tokenProblems[oauthErrorCode(error) ?? ""];
      if (problem) {
        rejectToken(problem);
        return;
      }
      setError(
        oauthErrorCode(error) === "OAUTH_CHANGED"
          ? t`This connection changed. Close and reopen it.`
          : t`Could not save the connection. Check the details and try again.`,
      );
    } finally {
      if (!redirect) {
        saving.current = false;
        setBusy(false);
        setRedirecting(false);
      }
      void cache.invalidateQueries({ queryKey: connectionsQuery.queryKey });
    }
  }
  const close = () => {
    onClose();
  };
  if (failedRevoke)
    return (
      <SettingsDialog
        key="revocation"
        title={
          kind === "disconnect"
            ? t`${name} is disconnected here`
            : t`Sign in again`
        }
        icon={icon}
        onClose={close}
        footer={<Button onClick={close}>{t`Close`}</Button>}
      >
        <div role="alert">
          <Attention>{t`Google did not confirm that access ended.`}</Attention>
        </div>
        <p className="text-sm">
          <Trans>
            Remove the app in{" "}
            <OutsideLink href="https://myaccount.google.com/connections">
              your Google Account
            </OutsideLink>
            .
          </Trans>
        </p>
      </SettingsDialog>
    );
  const editClient = connection && (
    <Button
      variant="outline"
      type="button"
      size="sm"
      disabled={busy}
      onClick={() => {
        open({ kind: "client", connection });
      }}
    >{t`Edit client`}</Button>
  );
  const replaceToken = connection && (
    <Button
      variant="outline"
      type="button"
      size={connection.status === "connected" ? "sm" : "default"}
      disabled={busy}
      onClick={() => {
        open({ kind: "token", connection });
      }}
    >{t`Replace token`}</Button>
  );
  return (
    <SettingsDialog
      title={title}
      icon={kind === "rename" || kind === "disconnect" ? null : icon}
      busy={busy && !redirecting}
      onClose={close}
      footer={
        <>
          <Button
            variant="outline"
            disabled={busy && !redirecting}
            onClick={close}
          >{t`Cancel`}</Button>
          {kind === "access" && retained && !adding && dirty && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void submit(false)}
            >{t`Save only`}</Button>
          )}
          <Button
            form={id}
            type="submit"
            disabled={disabled}
            variant={kind === "disconnect" ? "destructive" : "default"}
            className={kind === "access" ? "min-w-34" : ""}
          >
            {busy
              ? kind === "create" && usesToken
                ? t`Connecting…`
                : t`Saving…`
              : kind === "create"
                ? usesToken
                  ? t`Connect`
                  : t`Continue to ${providerName}`
                : kind === "disconnect"
                  ? t`Disconnect`
                  : signIn
                    ? t`Save and sign in`
                    : t`Save`}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-6"
        id={id}
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) void submit(signIn);
        }}
      >
        {kind === "disconnect" && (
          <div className="flex flex-col gap-3 text-sm">
            <p>{text.disconnect}</p>
            <p>{text.kept}</p>
            {provider === "notion" && (
              <p>
                <Trans>
                  The token stays valid until you delete the connection{" "}
                  <NotionPortalLink>in Notion</NotionPortalLink>.
                </Trans>
              </p>
            )}
          </div>
        )}
        {kind === "rename" && (
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>{t`Name`}</FieldLabel>
            <Input
              id={`${id}-name`}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
              maxLength={200}
              required
            />
            <FieldHelp>{t`The assistant sees this name.`}</FieldHelp>
          </Field>
        )}
        {editingToken && (
          <div className="flex flex-col gap-5">
            {connection ? (
              <ReplaceSteps
                name={connection.name}
                workspace={connection.account}
              />
            ) : (
              <NotionSteps />
            )}
            <TokenField
              input={tokenInput}
              initial={pasted}
              problem={tokenProblem}
              onEdit={(filled) => {
                setTokenFilled(filled);
                setTokenProblem(null);
              }}
              onAdd={() => {
                open({
                  kind: "create",
                  provider,
                  token: tokenInput.current?.value ?? "",
                });
              }}
            />
          </div>
        )}
        {editingClient && (
          <ClientFields
            connection={connection}
            redirectUri={redirectUri}
            clientId={clientId}
            setClientId={setClientId}
            secretInput={secretInput}
            setEntered={setEntered}
          />
        )}
        {kind === "access" && connection && problem(connection) && (
          <div className="flex items-center justify-between gap-3">
            <Status item={connection} />
            {connection.status === "client" ? (
              editClient
            ) : usesToken ? (
              replaceToken
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={native || busy}
                onClick={() => void submit(true)}
              >{t`Sign in again`}</Button>
            )}
          </div>
        )}
        {(kind === "access" || kind === "create") && (
          <AccessFields
            provider={provider}
            value={access}
            set={setAccess}
            retained={retained}
          />
        )}
        {kind === "access" && connection && (
          <Part title={t`Account`}>
            <Facts
              rows={[
                ...(connection.account === connection.name
                  ? []
                  : [
                      [
                        usesToken ? t`Workspace` : t`Email`,
                        connection.account,
                      ] as [string, string],
                    ]),
                [
                  t`Reference`,
                  <CopyValue
                    key="ref"
                    value={connection.ref}
                    label={t`Copy reference`}
                  />,
                ],
                connection.clientId === undefined
                  ? [
                      t`Pages`,
                      <NotionPortalLink key="pages">
                        {t`Choose in Notion`}
                      </NotionPortalLink>,
                    ]
                  : [
                      t`Client ID`,
                      <CopyValue
                        key="client"
                        value={connection.clientId}
                        label={t`Copy client ID`}
                      />,
                    ],
              ]}
            />
            {usesToken
              ? connection.status === "connected" && (
                  <div className="mt-2">{replaceToken}</div>
                )
              : connection.status !== "client" && <div>{editClient}</div>}
          </Part>
        )}
      </form>
      {native && signIn && (
        <Attention>{t`Open Settings in a browser to sign in.`}</Attention>
      )}
      {error && (
        <div role="alert">
          <Attention danger>{error}</Attention>
        </div>
      )}
    </SettingsDialog>
  );
}
const tokenProblems: Partial<Record<string, TokenProblem>> = {
  OAUTH_RECONNECT: "rejected",
  OAUTH_INVALID: "personal",
  OAUTH_UPSTREAM: "unavailable",
  OAUTH_IDENTITY_MISMATCH: "other",
};
