import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { CopyIcon, CheckIcon } from "lucide-react";
import { type ReactNode, type RefObject, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel, FieldHelp } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  type ConnectionAccess,
  type ConnectionDto,
  type ConnectionProvider,
} from "@/definitions/connection.defn";

import {
  MicrosoftAccountLink,
  OutsideLink,
  useProviderText,
} from "./connectionProviders";
import { Attention, Part } from "./SettingsDialog";

export function CopyValue({
  label,
  value,
  wrap = false,
}: {
  label: string;
  value: string;
  wrap?: boolean;
}) {
  const { t } = useLingui();
  const [copy, setCopy] = useState<"idle" | "ok" | "error">("idle");
  return (
    <span className="flex items-center gap-1">
      <span
        className={
          wrap
            ? "min-w-0 font-mono text-xs/5 wrap-anywhere"
            : "min-w-0 truncate font-mono text-xs/5"
        }
        title={value}
      >
        {value}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-adaptive"
        className="-my-1.5 shrink-0"
        aria-label={label}
        onClick={() => {
          void Promise.resolve()
            .then(() => navigator.clipboard.writeText(value))
            .then(
              () => {
                setCopy("ok");
              },
              () => {
                setCopy("error");
              },
            );
        }}
      >
        {copy === "ok" ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      </Button>
      <span
        role="status"
        className={copy === "error" ? "text-sm text-destructive" : "sr-only"}
      >
        {copy === "ok"
          ? t`Copied`
          : copy === "error"
            ? t`Could not copy. Select the text instead.`
            : null}
      </span>
    </span>
  );
}
const entra = "https://entra.microsoft.com/";

export function ClientFields({
  provider,
  secretOnly,
  expiresInput,
  status,
  connection,
  redirectUri,
  clientId,
  setClientId,
  setEntered,
  secretInput,
}: {
  provider: ConnectionProvider;
  secretOnly: boolean;
  expiresInput: RefObject<HTMLInputElement | null>;
  status: ReactNode;
  connection: ConnectionDto | undefined;
  redirectUri: string;
  clientId: string;
  setClientId: (next: string) => void;
  setEntered: (value: boolean) => void;
  secretInput: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useLingui();
  const id = useId();
  const outlook = provider === "outlook";
  const fields = (
    <>
      {!secretOnly && (
        <Field>
          <FieldLabel htmlFor={`${id}-id`}>
            {outlook ? t`Application (client) ID` : t`Client ID`}
          </FieldLabel>
          <Input
            id={`${id}-id`}
            required
            autoComplete="off"
            spellCheck={false}
            aria-describedby={connection ? `${id}-id-help` : undefined}
            value={clientId}
            maxLength={2048}
            onChange={(event) => {
              setClientId(event.target.value);
            }}
          />
          {connection && (
            <FieldHelp
              id={`${id}-id-help`}
            >{t`Changing it requires signing in again.`}</FieldHelp>
          )}
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor={`${id}-secret`}>{t`Client secret`}</FieldLabel>
        <Input
          id={`${id}-secret`}
          type="password"
          ref={secretInput}
          aria-describedby={
            connection && outlook ? `${id}-secret-help` : undefined
          }
          autoComplete="new-password"
          data-1p-ignore
          data-bwignore
          data-lpignore="true"
          required
          maxLength={16384}
          onChange={(e) => {
            setEntered(Boolean(e.target.value.trim()));
          }}
        />
        {connection &&
          (outlook ? (
            <>
              {status}
              <FieldHelp
                id={`${id}-secret-help`}
              >{t`Copy the secret's value, not its ID.`}</FieldHelp>
              <OutsideLink
                href={entra}
              >{t`Create a secret in Microsoft Entra`}</OutsideLink>
            </>
          ) : (
            <>
              {connection.status === "client" && (
                <Attention
                  danger
                >{t`Google rejected the saved client ID or secret.`}</Attention>
              )}
              <OutsideLink href="https://console.cloud.google.com/auth/clients">{t`Open Google Cloud`}</OutsideLink>
            </>
          ))}
      </Field>
      {outlook && (
        <Field>
          <FieldLabel
            htmlFor={`${id}-expires`}
          >{t`Secret expires (optional)`}</FieldLabel>
          <Input
            id={`${id}-expires`}
            type="date"
            ref={expiresInput}
            className="w-44"
            autoComplete="off"
            max="9999-12-31"
            aria-describedby={`${id}-expires-help`}
          />
          <FieldHelp
            id={`${id}-expires-help`}
          >{t`Microsoft shows this date next to the secret. If you enter it, Settings warns you 30 days before.`}</FieldHelp>
        </Field>
      )}
    </>
  );
  if (connection)
    return (
      <>
        {outlook ? (
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {connection.account}
          </p>
        ) : (
          <p
            title={connection.name}
            className="truncate text-sm text-muted-foreground"
          >
            {connection.name}
          </p>
        )}
        {fields}
      </>
    );
  const redirect = (
    <div className="my-1">
      <CopyValue wrap value={redirectUri} label={t`Copy redirect URI`} />
    </div>
  );
  if (outlook)
    return (
      <Part title={t`Microsoft Entra app`}>
        <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm">
          <li>
            <Trans>
              <OutsideLink href={entra}>Register an app</OutsideLink> for any
              Entra ID tenant and personal Microsoft accounts. You need an Azure
              subscription.
            </Trans>
          </li>
          <li>
            {t`Add this redirect URI for the Web platform:`}
            {redirect}
          </li>
          <li>{t`In Certificates & secrets, create a client secret. Copy its value, not its ID.`}</li>
        </ol>
        {fields}
      </Part>
    );
  return (
    <Part title={t`Google Cloud client`}>
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm">
        <li>
          <Trans>
            <OutsideLink href="https://console.cloud.google.com/">
              Create a project
            </OutsideLink>{" "}
            and choose Personal mode if only you will sign in.
          </Trans>
        </li>
        <li>{t`Enable the APIs you need: Gmail, Google Calendar, Google Drive and Google Sheets.`}</li>
        <li>
          <Trans>
            <OutsideLink href="https://console.cloud.google.com/auth/clients">
              Create a web client
            </OutsideLink>{" "}
            with this redirect URI:
          </Trans>
          {redirect}
        </li>
      </ol>
      {fields}
    </Part>
  );
}
function Switch({
  label,
  help,
  warning,
  checked,
  set,
}: {
  label: string;
  help: string;
  warning?: ReactNode;
  checked: boolean;
  set: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col">
      <label className="flex min-h-9 items-center gap-2.5 text-sm font-medium pointer-coarse:min-h-11">
        <Checkbox
          checked={checked}
          onCheckedChange={set}
          aria-describedby={warning ? `${id} ${id}-warning` : id}
        />
        {label}
      </label>
      <span
        id={id}
        className="ps-6.5 text-sm text-pretty text-muted-foreground pointer-coarse:-mt-2"
      >
        {help}
      </span>
      {warning !== undefined && (
        <div className="ps-6.5 empty:hidden" role="status" id={`${id}-warning`}>
          {warning}
        </div>
      )}
    </div>
  );
}
export function AccessFields({
  value,
  set,
  retained,
  watches = 0,
  saved,
  provider,
  connection,
}: {
  value: ConnectionAccess;
  set: (value: ConnectionAccess) => void;
  retained: ConnectionDto | undefined;
  saved: boolean;
  connection: ConnectionDto | undefined;
  provider: ConnectionProvider;
  watches?: number | null;
}) {
  const { t } = useLingui();
  const text = useProviderText(provider);
  return (
    <Part title={t`Allow the assistant to`}>
      <div className="flex flex-col gap-2">
        <Switch
          label={t`Read`}
          help={
            value.read && connection?.declined?.includes("read")
              ? t`Requested but not granted. Sign in again to allow this action.`
              : text.read
          }
          checked={value.read}
          set={(read) => {
            set({ ...value, read });
          }}
          warning={
            value.read || watches === 0 ? null : provider === "notion" ? (
              <Attention>
                {watches === null ? (
                  <Trans>
                    Watches pause while Read is off. Pending matches are lost
                    and new changes are skipped.
                  </Trans>
                ) : (
                  <Plural
                    value={watches}
                    one="# watch pauses while Read is off. Pending matches are lost and new changes are skipped."
                    other="# watches pause while Read is off. Pending matches are lost and new changes are skipped."
                  />
                )}
              </Attention>
            ) : watches === null ? (
              <Attention>
                <Trans>
                  Watches pause while Read is off. Mail from that time is
                  skipped.
                </Trans>
              </Attention>
            ) : (
              <Attention>
                <Plural
                  value={watches}
                  one="# watch pauses while Read is off. Mail from that time is skipped."
                  other="# watches pause while Read is off. Mail from that time is skipped."
                />
              </Attention>
            )
          }
        />
        <Switch
          label={t`Change`}
          help={
            value.write && connection?.declined?.includes("write")
              ? t`Requested but not granted. Sign in again to allow this action.`
              : text.write
          }
          checked={value.write}
          set={(write) => {
            set({ ...value, write });
          }}
        />
        {text.send !== undefined && (
          <Switch
            label={t`Send`}
            help={
              value.send && connection?.declined?.includes("send")
                ? t`Requested but not granted. Sign in again to allow this action.`
                : text.send
            }
            checked={value.send}
            set={(send) => {
              set({ ...value, send });
            }}
          />
        )}
        {provider === "google" && (
          <>
            {connection &&
              !connection.missing.includes("drive") &&
              !connection.granted?.includes("fileRead") && (
                <span className="pt-2 text-sm text-pretty text-muted-foreground">{t`Adding file access requires a new sign-in.`}</span>
              )}
            <Switch
              label={t`Read files`}
              help={
                value.fileRead && connection?.declined?.includes("fileRead")
                  ? t`Requested but not granted. Sign in again to read Drive and Sheets.`
                  : t`Search all of Drive, download files and read Docs and Sheets.`
              }
              checked={!!value.fileRead}
              set={(fileRead) => {
                set({ ...value, fileRead });
              }}
            />
            <Switch
              label={t`Change files`}
              help={
                value.fileWrite && connection?.declined?.includes("fileWrite")
                  ? t`Requested but not granted. Sign in again to change Drive and Sheets.`
                  : t`Upload, move and rename files, create folders and edit Sheets. Shared folders can give others access.`
              }
              checked={!!value.fileWrite}
              set={(fileWrite) => {
                set({ ...value, fileWrite });
              }}
            />
          </>
        )}
        <Switch
          label={t`Use in commands`}
          help={text.commands}
          checked={value.commands}
          set={(commands) => {
            set({ ...value, commands });
          }}
        />
        <div className="flex flex-col gap-1 ps-6.5">
          {provider === "outlook" &&
            value.write &&
            value.commands &&
            !value.read && (
              <Attention>{t`Change lets scripts read mail and calendars even when Read is off. Turn off Use in commands to stop script access.`}</Attention>
            )}
          {retained?.provider === "outlook" && value.write && !value.send && (
            <Attention>{text.warning}</Attention>
          )}
          <Attention>
            {retained?.provider === "outlook" ? (
              <span className="flex flex-col gap-1">
                {saved
                  ? t`Scripts can keep the access you turned off. To end it, remove the app in Microsoft, then sign in again here.`
                  : t`Scripts can keep the access you turned off. To end it, save, remove the app in Microsoft, then sign in again here.`}
                <MicrosoftAccountLink personal={retained.personal} />
              </span>
            ) : retained ? (
              t`Scripts keep the access you turned off until you sign in again.`
            ) : (
              text.warning
            )}
            {provider === "google" &&
              (value.write || retained?.granted?.includes("write")) &&
              !value.send && (
                <>
                  {" "}
                  {t`Scripts can send mail and invitations even with Send off.`}
                </>
              )}
            {provider === "google" &&
              (value.fileWrite || retained?.granted?.includes("fileWrite")) && (
                <> {t`Scripts can read, share and delete files.`}</>
              )}
          </Attention>
        </div>
      </div>
    </Part>
  );
}
