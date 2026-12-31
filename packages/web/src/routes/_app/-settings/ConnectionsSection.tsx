import { msg, plural } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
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
  secretDays,
  toolPermissions,
  type ConnectionAccess,
  type ConnectionDto,
  type ConnectionProvider,
  type ConnectionActionInput,
} from "@/definitions/connection.defn";
import { watchableProviders } from "@/definitions/watch.defn";
import { useIsNativeApp } from "@/lib/nativeApp";
import { oauthErrorCode } from "@/lib/oauthQuery";
import { client } from "@/lib/orpc";

import { CopyValue, AccessFields, ClientFields } from "./ConnectionFields";
import {
  MicrosoftAccountLink,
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
import { useNotionWatchSetup } from "./NotionWatchSetup";
import { PushDialog, PushPart, OutlookDelay } from "./PushSetup";
import { SettingsDialog, Attention, Facts, Part } from "./SettingsDialog";
import {
  SettingsList,
  SettingsSection,
  SettingsRow,
  RowText,
} from "./SettingsList";
import {
  connectionFix,
  type ConnectionFix,
  connectionsQuery,
  connectionProblem as problem,
  pushNeedsSetup,
  watchesQuery,
} from "./settingsQueries";
const providerIcon = (provider: ConnectionProvider) => (
  <ProviderIcon
    provider={provider}
    className={cn(
      "mt-0.5 size-5 shrink-0 self-start",
      provider === "outlook" && "p-px",
    )}
  />
);
const fixes = {
  client: msg`Edit client`,
  secret: msg`Replace secret`,
  token: msg`Replace token`,
  access: msg`Sign in again`,
};
type Panel =
  | { kind: "create"; provider: ConnectionProvider; token?: string }
  | {
      kind: ConnectionFix | "rename" | "disconnect" | "push";
      connection: ConnectionDto;
    };
function expiryDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(value));
}
function Status({ item, fix }: { item: ConnectionDto; fix: ConnectionFix }) {
  const { t, i18n } = useLingui();
  if (fix === "secret") {
    const days = secretDays(item);
    if (item.status === "expired" || !item.secretExpires || days === null)
      return <Attention danger>{t`Secret expired.`}</Attention>;
    const date = expiryDate(item.secretExpires, i18n.locale);
    return (
      <Attention danger={days <= 0}>
        {days <= 0 ? (
          t`Secret expired on ${date}.`
        ) : (
          <span
            title={date}
          >{t`Secret expires in ${plural(days, { one: "# day", other: "# days" })}.`}</span>
        )}
      </Attention>
    );
  }
  if (fix === "client")
    return (
      <Attention danger>
        {item.provider === "outlook"
          ? t`Microsoft rejected the client.`
          : t`Google rejected the client.`}
      </Attention>
    );
  if (fix === "token")
    return <Attention danger>{t`Notion rejected the token.`}</Attention>;
  if (item.status === "approval")
    return (
      <Attention
        danger
      >{t`Ask your Microsoft administrator to approve this app, then sign in again.`}</Attention>
    );
  if (item.status === "reconnect")
    return (
      <Attention danger>{t`Sign in again to use this account.`}</Attention>
    );
  if (item.missing.includes("drive")) {
    const services = new Intl.ListFormat(i18n.locale).format(
      item.missing.map(
        (service) =>
          ({
            mail: t`Gmail`,
            calendar: t`Calendar`,
            drive: t`Drive`,
            sheets: t`Sheets`,
            notion: t`Notion`,
          })[service],
      ),
    );
    return <Attention>{t`Missing permissions for ${services}.`}</Attention>;
  }
  return (
    <Attention>
      {item.missing.length === 2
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
    access.fileRead && t`Read files`,
    access.fileWrite && t`Change files`,
    access.commands && t`Commands`,
  ].filter(Boolean);
  return (
    <span className="text-sm text-muted-foreground">
      {labels.length
        ? labels
            .map((label) => String(label).replaceAll(" ", "\u00a0"))
            .join(", ")
        : t`All access is off`}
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
  const { t, i18n } = useLingui();
  const native = useIsNativeApp();
  const [selected, setOpened] = useState<
    Panel | { kind: "pending"; id: string } | null
  >(() => (connectedId ? { kind: "pending", id: connectedId } : null));
  const [status, setStatus] = useState("");
  const query = useQuery(connectionsQuery);
  const watches = useQuery(watchesQuery);
  const pushProblem = (c: ConnectionDto) => pushNeedsSetup(c, watches.data);
  const attention = (c: ConnectionDto) => problem(c) || pushProblem(c);
  const items = query.data?.connections.toSorted(
    (a, b) => Number(attention(b)) - Number(attention(a)),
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
      {native && items?.some((c) => connectionFix(c) === "access") && (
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
          <p className="border-y py-4 text-sm text-muted-foreground">{t`Connect Google for mail, calendar and files, Outlook for mail and calendar, or Notion for pages and databases.`}</p>
        ) : (
          <SettingsList
            items={items}
            find={t`Find a connection`}
            text={(c) => `${c.name} ${c.account} ${c.ref}`}
            filter={{ label: t`With problems`, matches: attention }}
          >
            {(connection) => {
              const { name, account, access, provider } = connection;
              const fix = connectionFix(connection);
              const label = fix && i18n._(fixes[fix]);
              return (
                <SettingsRow
                  key={connection.id}
                  name={name}
                  wrapName={provider === "outlook" && name === account}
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
                    fix ? (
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
                    ) : (
                      provider === "google" &&
                      pushProblem(connection) && (
                        <Button
                          variant="outline"
                          aria-label={t`Edit setup: ${name}`}
                          className="pointer-coarse:h-11"
                          onClick={() => {
                            open({ kind: "push", connection });
                          }}
                        >{t`Edit setup`}</Button>
                      )
                    )
                  }
                >
                  {account !== name && (
                    <RowText wrap={provider === "outlook"}>{account}</RowText>
                  )}
                  <Enabled access={access} />
                  {fix && <Status item={connection} fix={fix} />}
                  {pushProblem(connection) &&
                    (provider === "outlook" ? (
                      <OutlookDelay />
                    ) : (
                      <Attention>{t`Faster delivery stopped.`}</Attention>
                    ))}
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
  const { t, i18n } = useLingui();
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
                {i18n._(providerNames[provider])}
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
  const { t, i18n } = useLingui();
  const native = useIsNativeApp();
  const cache = useQueryClient();
  const id = useId();
  const kind = panel.kind;
  const connection = panel.kind === "create" ? undefined : panel.connection;
  const provider =
    panel.kind === "create" ? panel.provider : panel.connection.provider;
  const providerName = i18n._(providerNames[provider]);
  const outlook = provider === "outlook";
  const fix = connection && connectionFix(connection);
  const text = useProviderText(provider);
  const icon = providerIcon(provider);
  const pasted = (panel.kind === "create" && panel.token) || "";
  const tokenInput = useRef<HTMLInputElement>(null);
  const [tokenProblem, setTokenProblem] = useState<TokenProblem | null>(null);
  const [tokenFilled, setTokenFilled] = useState(pasted !== "");
  const initialAccess = { ...(connection?.access ?? defaultAccess) };
  for (const key of connection?.declined ?? []) initialAccess[key] = true;
  const [access, setAccess] = useState(initialAccess);
  const [clientId, setClientId] = useState(connection?.clientId ?? "");
  const watches = useQuery(watchesQuery);
  const source = watches.data?.sources.find(
    (item) => item.connectionId === connection?.id,
  );
  const watchCount =
    watches.data?.watches.filter(
      (watch) => watch.connection.id === connection?.id,
    ).length ?? 0;
  const [pushOpen, setPushOpen] = useState(false);
  const [entered, setEntered] = useState(false);
  const [name, setName] = useState(connection?.name ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  useEffect(() => {
    function restore(event: PageTransitionEvent) {
      if (event.persisted) {
        saving.current = false;
        setSubmitting(false);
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
  const expiresInput = useRef<HTMLInputElement>(null);
  const dirty =
    !!connection &&
    (access.commands !== initialAccess.commands ||
      toolPermissions.some((key) => !!access[key] !== !!initialAccess[key]));
  const retained = !!connection && retainsAccess(connection, access);
  const adding = !!connection && needsSignIn(connection, access);
  const retainedSignIn =
    retained &&
    (!outlook ||
      (!dirty && connection.status === "connected" && fix !== "access"));
  const signIn =
    kind === "client"
      ? clientId.trim() !== connection?.clientId
      : kind === "access" && (adding || retainedSignIn);
  const usesToken = !signsInWithBrowser(provider);
  const editingToken = usesToken && (kind === "create" || kind === "token");
  const editingClient =
    !usesToken && (kind === "create" || kind === "client" || kind === "secret");
  const loadingCount =
    watchableProviders.includes(provider) &&
    (!watches.isSuccess || watches.isFetching);
  const pendingCount = kind === "disconnect" && loadingCount;
  const countStatus = loadingCount && (
    <LoadState
      failed={watches.isError}
      retrying={watches.isFetching}
      onRetry={() => void watches.refetch()}
      loading={<Trans>Loading watches…</Trans>}
      error={<Trans>Could not load the watches. Try again.</Trans>}
    />
  );
  const notionSetup = useNotionWatchSetup({
    connection:
      kind === "access" && provider === "notion" ? connection : undefined,
    watchCount,
    countStatus,
    disabled: submitting,
  });
  const busy = submitting || notionSetup.busy;
  const disabled =
    busy ||
    pendingCount ||
    (editingClient && (!entered || !clientId.trim())) ||
    (editingToken && !tokenFilled) ||
    (kind === "rename" && (!name.trim() || name.trim() === connection?.name)) ||
    (kind === "access" && !dirty && !retainedSignIn) ||
    (native && (signIn || (kind === "create" && !usesToken)));
  const originalName = connection?.name;
  const title =
    kind === "create"
      ? t`Connect ${providerName}`
      : kind === "rename"
        ? t`Rename ${originalName}`
        : kind === "disconnect"
          ? t`Disconnect ${name}?`
          : kind === "access"
            ? name
            : kind === "push"
              ? t`Faster delivery`
              : i18n._(fixes[kind]);
  function rejectToken(problem: TokenProblem) {
    setTokenProblem(problem);
    tokenInput.current?.focus();
  }
  async function submit(auth: boolean) {
    if (pendingCount || notionSetup.busy || saving.current || (native && auth))
      return;
    const credentials = () => ({
      clientId,
      clientSecret: secretInput.current?.value ?? "",
      ...(expiresInput.current?.value && {
        secretExpires: expiresInput.current.value,
      }),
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
        case "secret":
        case "client":
          input = { action: "client", ...target, ...credentials() };
          break;
        case "token":
          input = { action: "token", ...target, token: token.data ?? "" };
          break;
        case "disconnect":
          input = { action: "disconnect", ...target, watchCount };
          break;
        case "push":
          return;
      }
    }
    saving.current = true;
    setSubmitting(true);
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
      if (provider === "google" && result.revocationFailed) {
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
        setSubmitting(false);
        setRedirecting(false);
      }
      void cache.invalidateQueries({ queryKey: connectionsQuery.queryKey });
      void cache.invalidateQueries({ queryKey: watchesQuery.queryKey });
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
  function credentialsButton(kind: Exclude<ConnectionFix, "access">) {
    if (!connection) return null;
    return (
      <Button
        variant="outline"
        type="button"
        size={
          kind === "token" && connection.status !== "connected"
            ? "default"
            : "sm"
        }
        disabled={busy}
        onClick={() => {
          open({ kind, connection });
        }}
      >
        {i18n._(fixes[kind])}
      </Button>
    );
  }
  if (notionSetup.dialog) return notionSetup.dialog;
  if (source && (pushOpen || kind === "push"))
    return (
      <PushDialog
        source={source}
        onClose={(message) => {
          if (kind === "push" || (message && !dirty)) onClose(message);
          else setPushOpen(false);
        }}
      />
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
          {kind === "access" && retained && !adding && dirty && !outlook && (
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
            {submitting
              ? kind === "create" && usesToken
                ? t`Connecting…`
                : t`Saving…`
              : kind === "create"
                ? text.connect
                : kind === "disconnect"
                  ? t`Disconnect`
                  : signIn
                    ? outlook && kind === "access" && !dirty
                      ? t`Sign in again`
                      : t`Save and sign in`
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
        {kind === "disconnect" && countStatus}
        {kind === "disconnect" && (
          <div className="flex flex-col gap-3 text-sm">
            {outlook && connection && connection.account !== name && (
              <p className="wrap-anywhere text-muted-foreground">
                {connection.account}
              </p>
            )}
            <p>{text.disconnect}</p>
            {!pendingCount && provider === "notion" && (
              <p className="font-medium">
                <Plural
                  value={watchCount}
                  _0="Remove any watch subscription in Notion too."
                  one="This deletes # watch and stops delivery here. Remove the subscription in Notion too."
                  other="This deletes # watches and stops delivery here. Remove the subscription in Notion too."
                />
              </p>
            )}
            {!pendingCount && provider !== "notion" && watchCount > 0 && (
              <p>
                <Plural
                  value={watchCount}
                  one="Its # watch is deleted."
                  other="Its # watches are deleted."
                />
              </p>
            )}
            <p>{text.kept}</p>
            {outlook && connection && (
              <>
                <p>{t`Microsoft keeps the permission you granted until you remove the app there.`}</p>
                <MicrosoftAccountLink personal={connection.personal} />
              </>
            )}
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
              <ReplaceSteps name={connection.name} />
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
            provider={provider}
            secretOnly={kind === "secret"}
            expiresInput={expiresInput}
            status={
              connection &&
              (fix === "client" || fix === "secret") && (
                <Status item={connection} fix={fix} />
              )
            }
            connection={connection}
            redirectUri={redirectUri}
            clientId={clientId}
            setClientId={setClientId}
            secretInput={secretInput}
            setEntered={setEntered}
          />
        )}
        {kind === "access" && connection && fix && (
          <div className="flex items-center justify-between gap-3">
            <Status item={connection} fix={fix} />
            {fix !== "access" ? (
              credentialsButton(fix)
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
            connection={connection}
            provider={provider}
            value={access}
            set={setAccess}
            retained={retained ? connection : undefined}
            saved={!dirty}
            watches={
              kind === "access" && !watches.isSuccess ? null : watchCount
            }
          />
        )}
        {kind === "access" &&
          outlook &&
          connection &&
          access.read &&
          pushNeedsSetup(connection, watches.data) && <OutlookDelay />}
        {kind === "access" && source && (
          <PushPart
            source={source}
            readOff={!access.read}
            onOpen={() => {
              setPushOpen(true);
            }}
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
                        usesToken
                          ? t`Workspace`
                          : outlook
                            ? t`Sign-in address`
                            : t`Email`,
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
                ...(outlook
                  ? [
                      [
                        t`Secret expires`,
                        connection.secretExpires
                          ? expiryDate(connection.secretExpires, i18n.locale)
                          : t`Not set`,
                      ] as [string, string],
                    ]
                  : []),
              ]}
            />
            {usesToken
              ? connection.status === "connected" && (
                  <div className="mt-2">{credentialsButton("token")}</div>
                )
              : connection.status !== "client" && (
                  <div>{credentialsButton("client")}</div>
                )}
          </Part>
        )}
        {notionSetup.part}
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
