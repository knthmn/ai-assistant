import { Plural, Trans, useLingui } from "@lingui/react/macro";
import Google from "@lobehub/icons/es/Google/components/Mono.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { LoadState } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel, FieldHelp } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  defaultAccess,
  needsSignIn,
  retainsAccess,
  type ConnectionAccess,
  type ConnectionDto,
  type ConnectionActionInput,
} from "@/definitions/connection.defn";
import { useIsNativeApp } from "@/lib/nativeApp";
import { oauthErrorCode } from "@/lib/oauthQuery";
import { client } from "@/lib/orpc";

import {
  CopyValue,
  AccessFields,
  ClientFields,
  GoogleLink,
} from "./ConnectionFields";
import { PushDialog, PushPart } from "./PushSetup";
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
  pushNeedsSetup,
  watchesQuery,
} from "./settingsQueries";
const icon = (
  <Google aria-hidden className="mt-0.5 size-5 shrink-0 self-start" />
);
type Panel =
  | { kind: "create" }
  | {
      kind: "access" | "client" | "rename" | "disconnect" | "push";
      connection: ConnectionDto;
    };
function Status({ item }: { item: ConnectionDto }) {
  const { t } = useLingui();
  if (!problem(item)) return null;
  return (
    <Attention danger={item.status !== "connected"}>
      {item.status === "reconnect"
        ? t`Sign in again to use this account.`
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
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="pointer-coarse:h-11"
          disabled={native || !query.data}
          onClick={() => {
            open({ kind: "create" });
          }}
        >
          <PlusIcon aria-hidden />
          {t`Connect Google`}
        </Button>
      }
    >
      {native && (
        <FieldHelp>{t`Open this page in a browser to connect an account or sign in again.`}</FieldHelp>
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
          <p className="border-y py-4 text-sm text-muted-foreground">{t`Connect Google to use your mail and calendar in the chat.`}</p>
        ) : (
          <SettingsList
            items={items}
            find={t`Find a connection`}
            text={(c) => `${c.name} ${c.account} ${c.ref}`}
            filter={{ label: t`With problems`, matches: attention }}
          >
            {(connection) => {
              const { name, account, access } = connection;
              const edit = connection.status === "client";
              const label = edit ? t`Edit client` : t`Sign in again`;
              return (
                <SettingsRow
                  key={connection.id}
                  name={name}
                  icon={icon}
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
                    problem(connection) ? (
                      <Button
                        variant="outline"
                        aria-label={t`${label}: ${name}`}
                        disabled={native && !edit}
                        className="pointer-coarse:h-11"
                        onClick={() => {
                          open({
                            kind: edit ? "client" : "access",
                            connection,
                          });
                        }}
                      >
                        {label}
                      </Button>
                    ) : (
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
                  {account !== name && <RowText>{account}</RowText>}
                  <Enabled access={access} />
                  <Status item={connection} />
                  {pushProblem(connection) && (
                    <Attention>{t`Faster delivery stopped.`}</Attention>
                  )}
                </SettingsRow>
              );
            }}
          </SettingsList>
        ))}
      {opened && query.data && (
        <ConnectionDialog
          key={opened.kind}
          panel={opened}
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

function ConnectionDialog({
  panel,
  open,
  redirectUri,
  onClose,
}: {
  panel: Panel;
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
  const [access, setAccess] = useState(connection?.access ?? defaultAccess);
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
  const editingClient = kind === "create" || kind === "client";
  const pendingCount =
    kind === "disconnect" && (!watches.isSuccess || watches.isFetching);
  const disabled =
    busy ||
    pendingCount ||
    (editingClient && (!entered || !clientId.trim())) ||
    (kind === "rename" && (!name.trim() || name.trim() === connection?.name)) ||
    (kind === "access" && !dirty && !retained) ||
    (native && (signIn || kind === "create"));
  const originalName = connection?.name;
  const title =
    kind === "create"
      ? t`Connect Google`
      : kind === "client"
        ? t`Edit client`
        : kind === "rename"
          ? t`Rename ${originalName}`
          : kind === "disconnect"
            ? t`Disconnect ${name}?`
            : name;
  async function submit(auth: boolean) {
    if (pendingCount || saving.current || (native && auth)) return;
    const credentials = () => ({
      clientId,
      clientSecret: secretInput.current?.value ?? "",
    });
    let input: ConnectionActionInput;
    if (panel.kind === "create")
      input = { action: "create", access, ...credentials() };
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
        case "disconnect":
          input = { action: "disconnect", ...target, watchCount };
          break;
        case "push":
          return;
      }
    }
    saving.current = true;
    setBusy(true);
    setError("");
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
      onClose(kind === "disconnect" ? t`Disconnected.` : t`Saved.`);
    } catch (error) {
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
            <GoogleLink href="https://myaccount.google.com/connections">
              your Google Account
            </GoogleLink>
            .
          </Trans>
        </p>
      </SettingsDialog>
    );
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
              ? t`Saving…`
              : kind === "create"
                ? t`Continue to Google`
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
        {pendingCount && (
          <LoadState
            failed={watches.isError}
            retrying={watches.isFetching}
            onRetry={() => void watches.refetch()}
            loading={<Trans>Loading watches…</Trans>}
            error={<Trans>Could not load the watches. Try again.</Trans>}
          />
        )}
        {kind === "disconnect" && (
          <div className="flex flex-col gap-3 text-sm">
            <p>{t`The assistant loses access to this mail and calendar. The saved client ID and secret are deleted.`}</p>
            {!pendingCount && watchCount > 0 && (
              <p>
                <Plural
                  value={watchCount}
                  one="Its # watch is deleted."
                  other="Its # watches are deleted."
                />
              </p>
            )}
            <p>{t`Nothing in the Google account is deleted.`}</p>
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
            value={access}
            set={setAccess}
            retained={retained}
            watches={
              kind === "access" && !watches.isSuccess ? null : watchCount
            }
          />
        )}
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
                  : [[t`Email`, connection.account] as [string, string]]),
                [
                  t`Reference`,
                  <CopyValue
                    key="ref"
                    value={connection.ref}
                    label={t`Copy reference`}
                  />,
                ],
                [
                  t`Client ID`,
                  <CopyValue
                    key="client"
                    value={connection.clientId}
                    label={t`Copy client ID`}
                  />,
                ],
              ]}
            />
            {connection.status !== "client" && <div>{editClient}</div>}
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
