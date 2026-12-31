import { Trans, useLingui } from "@lingui/react/macro";
import { CopyIcon, CheckIcon, ExternalLinkIcon } from "lucide-react";
import { type RefObject, useId, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel, FieldHelp } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  type ConnectionAccess,
  type ConnectionDto,
} from "@/definitions/connection.defn";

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
export function GoogleLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 self-start text-sm underline underline-offset-3 pointer-coarse:min-h-11"
    >
      {children}
      <ExternalLinkIcon aria-hidden className="size-3.5" />
    </a>
  );
}
export function ClientFields({
  connection,
  redirectUri,
  clientId,
  setClientId,
  setEntered,
  secretInput,
}: {
  connection: ConnectionDto | undefined;
  redirectUri: string;
  clientId: string;
  setClientId: (next: string) => void;
  setEntered: (value: boolean) => void;
  secretInput: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useLingui();
  const id = useId();
  const fields = (
    <>
      <Field>
        <FieldLabel htmlFor={`${id}-id`}>{t`Client ID`}</FieldLabel>
        <Input
          id={`${id}-id`}
          required
          autoComplete="off"
          value={clientId}
          maxLength={2048}
          onChange={(event) => {
            setClientId(event.target.value);
          }}
        />
        {connection && (
          <FieldHelp>{t`Changing it requires signing in again.`}</FieldHelp>
        )}
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-secret`}>{t`Client secret`}</FieldLabel>
        <Input
          id={`${id}-secret`}
          type="password"
          ref={secretInput}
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
        {connection?.status === "client" && (
          <Attention
            danger
          >{t`Google rejected the saved client ID or secret.`}</Attention>
        )}
        {connection && (
          <GoogleLink href="https://console.cloud.google.com/auth/clients">{t`Open Google Cloud`}</GoogleLink>
        )}
      </Field>
    </>
  );
  if (connection)
    return (
      <>
        <p
          title={connection.name}
          className="truncate text-sm text-muted-foreground"
        >
          {connection.name}
        </p>
        {fields}
      </>
    );
  return (
    <Part title={t`Google Cloud client`}>
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm">
        <li>
          <Trans>
            <GoogleLink href="https://console.cloud.google.com/">
              Create a project
            </GoogleLink>{" "}
            and choose Personal mode if only you will sign in.
          </Trans>
        </li>
        <li>{t`Turn on the Gmail API and the Google Calendar API.`}</li>
        <li>
          <Trans>
            <GoogleLink href="https://console.cloud.google.com/auth/clients">
              Create a web client
            </GoogleLink>{" "}
            with this redirect URI:
          </Trans>
          <div className="my-1">
            <CopyValue wrap value={redirectUri} label={t`Copy redirect URI`} />
          </div>
        </li>
      </ol>
      {fields}
    </Part>
  );
}
function Switch({
  label,
  help,
  checked,
  set,
}: {
  label: string;
  help: string;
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
          aria-describedby={id}
        />
        {label}
      </label>
      <span
        id={id}
        className="ps-6.5 text-sm text-pretty text-muted-foreground pointer-coarse:-mt-2"
      >
        {help}
      </span>
    </div>
  );
}
export function AccessFields({
  value,
  set,
  retained,
}: {
  value: ConnectionAccess;
  set: (value: ConnectionAccess) => void;
  retained: boolean;
}) {
  const { t } = useLingui();
  return (
    <Part title={t`Allow the assistant to`}>
      <div className="flex flex-col gap-2">
        <Switch
          label={t`Read`}
          help={t`Read mail, calendars and events.`}
          checked={value.read}
          set={(read) => {
            set({ ...value, read });
          }}
        />
        <Switch
          label={t`Change`}
          help={t`Edit drafts, labels and events without guests.`}
          checked={value.write}
          set={(write) => {
            set({ ...value, write });
          }}
        />
        <Switch
          label={t`Send`}
          help={t`Send mail without asking you. With Change, also edit events with guests and answer invitations.`}
          checked={value.send}
          set={(send) => {
            set({ ...value, send });
          }}
        />
        <Switch
          label={t`Use in commands`}
          help={t`Let scripts call Google without seeing the token.`}
          checked={value.commands}
          set={(commands) => {
            set({ ...value, commands });
          }}
        />
        <div className="ps-6.5">
          <Attention>
            {retained
              ? t`Scripts keep the access you turned off until you sign in again.`
              : t`With Change on, scripts can also send mail and invite people, even when Send is off.`}
          </Attention>
        </div>
      </div>
    </Part>
  );
}
