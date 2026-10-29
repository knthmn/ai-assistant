import { useLingui } from "@lingui/react";
import { Trans, useLingui as useLinguiMacro } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Disclosure, ItemMenu, useItemMenu } from "@/components/layout/item";
import { Actions } from "@/components/layout/section";
import { StatusMessage } from "@/components/layout/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldHelp,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { MenuItem, MenuSeparator } from "@/components/ui/menu";
import {
  type OAuthAccountDto,
  type OAuthLastError,
  OAuthRenameInput,
} from "@/definitions/oauth.defn";
import { useIsNativeApp } from "@/lib/nativeApp";
import { oauthErrorCode, oauthQueryKey } from "@/lib/oauthQuery";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import { ScopeList } from "./OAuthConfiguration";
import { WarningNote } from "./SettingsWarning";

export type OAuthAccountOutcome = "disconnected" | "revocation" | "missing";

type Feedback = "renamed" | "changed" | "notReady" | "error";
type NameProblem = "empty" | "long";

export function OAuthAccount({
  account,
  integrationId,
  onOutcome,
}: {
  account: OAuthAccountDto;
  integrationId: string;
  onOutcome: (outcome: OAuthAccountOutcome) => void;
}) {
  const { i18n } = useLingui();
  const { t } = useLinguiMacro();
  const maxLength = new Intl.NumberFormat(i18n.locale).format(
    OAuthRenameInput.shape.name.maxLength ?? 0,
  );
  const accountLabel = account.name || account.ref;
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(account.needsName);
  const [name, setName] = useState(account.name);
  const [problem, setProblem] = useState<NameProblem | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const submitting = useRef(false);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const menu = useItemMenu();
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  const id = useId();
  const headingId = `${id}-heading`;
  const nameId = `${id}-name`;
  const nameErrorId = `${id}-name-error`;
  const reconnectNoteId = `${id}-reconnect-note`;
  const grantedCount = account.grantedScopes.length;
  const missingId = `${id}-missing`;
  const mutation = useMutation({
    mutationFn: async (action: "rename" | "disconnect" | "reconnect") => {
      if (action === "rename") {
        return client.oauth.renameAccount({
          id: account.id,
          revision: account.revision,
          name: name.trim(),
        });
      }
      if (action === "disconnect") {
        return client.oauth.disconnectAccount({
          id: account.id,
          revision: account.revision,
        });
      }
      return client.oauth.startConnect({
        integrationId,
        accountId: account.id,
      });
    },
    gcTime: 0,
  });

  function showFeedback(next: Feedback) {
    flushSync(() => {
      setFeedback(next);
    });
    feedbackRef.current?.focus();
  }

  async function perform(action: "rename" | "disconnect" | "reconnect") {
    if (submitting.current) return;
    submitting.current = true;
    setFeedback(null);
    try {
      const output = await mutation.mutateAsync(action);
      if ("url" in output) {
        window.location.assign(output.url);
        return;
      }
      if ("revocationFailed" in output) {
        await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
        onOutcome(output.revocationFailed ? "revocation" : "disconnected");
        return;
      } else {
        flushSync(() => {
          setEditing(false);
          setProblem(null);
          setFeedback("renamed");
        });
        feedbackRef.current?.focus();
      }
      await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
    } catch (error) {
      const code = oauthErrorCode(error);
      if (code === "OAUTH_NOT_FOUND") {
        await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
        onOutcome("missing");
        return;
      } else if (action === "rename" && code === "OAUTH_INVALID") {
        flushSync(() => {
          setProblem(name.trim() === "" ? "empty" : "long");
        });
        nameRef.current?.focus();
      } else {
        showFeedback(
          code === "OAUTH_CHANGED"
            ? "changed"
            : code === "OAUTH_NOT_READY"
              ? "notReady"
              : "error",
        );
      }
      await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
    } finally {
      mutation.reset();
      submitting.current = false;
    }
  }

  function submitName() {
    if (submitting.current || mutation.isPending) return;
    if (!OAuthRenameInput.shape.name.safeParse(name).success) {
      flushSync(() => {
        setProblem(name.trim() === "" ? "empty" : "long");
        setFeedback(null);
      });
      nameRef.current?.focus();
      return;
    }
    void perform("rename");
  }

  const lastErrorAt =
    account.lastErrorAt === null
      ? null
      : new Intl.DateTimeFormat(i18n.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(account.lastErrorAt);

  const reconnectRequired = account.status === "reconnect";
  const nativeApp = useIsNativeApp();
  const reconnectDescription = account.identityVerified
    ? undefined
    : reconnectNoteId;

  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h5 id={headingId} className="text-sm font-medium break-words">
              {account.name === "" ? (
                <Trans>Unnamed account</Trans>
              ) : (
                account.name
              )}
            </h5>
            {reconnectRequired ? (
              <Badge variant="destructive">
                <Trans>Reconnect required</Trans>
              </Badge>
            ) : null}
          </div>
          <p className="font-mono text-xs break-all text-muted-foreground">
            {account.ref}
          </p>
        </div>
        <ItemMenu label={t`Actions for ${accountLabel}`} control={menu}>
          <MenuItem
            onClick={() => {
              menu.focusOnClose(nameRef);
              flushSync(() => {
                setName(account.name);
                setEditing(true);
                setFeedback(null);
              });
            }}
          >
            <Trans>Rename account</Trans>
          </MenuItem>
          {reconnectRequired || nativeApp ? null : (
            <MenuItem
              aria-describedby={reconnectDescription}
              onClick={() => void perform("reconnect")}
            >
              <Trans>Reconnect account</Trans>
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem
            variant="destructive"
            onClick={() => {
              setConfirmingDisconnect(true);
            }}
          >
            <Trans>Disconnect account</Trans>
          </MenuItem>
        </ItemMenu>
      </div>
      <div className="flex flex-col gap-2 text-sm">
        <Disclosure summary={<Trans>Granted scopes ({grantedCount})</Trans>}>
          <ScopeList
            scopes={account.grantedScopes}
            label={t`Granted scopes`}
            className="text-muted-foreground"
          />
        </Disclosure>
        {account.missingScopes.length === 0 ? null : (
          <div className="flex flex-col gap-0.5 text-warning-foreground">
            <p id={missingId} className="text-xs font-medium">
              <Trans>Missing requested scopes</Trans>
            </p>
            <ScopeList scopes={account.missingScopes} labelledBy={missingId} />
          </div>
        )}
        {account.lastError === null ? null : (
          <p className="break-words text-destructive">
            <LastErrorText error={account.lastError} />
            {lastErrorAt === null ? null : (
              <span className="text-muted-foreground"> ({lastErrorAt})</span>
            )}
          </p>
        )}
      </div>
      {account.identityVerified ? null : (
        <WarningNote
          id={reconnectNoteId}
          summary={
            <Trans>
              When you reconnect, sign in with the same account at the service.
            </Trans>
          }
        >
          <Trans>
            The app has no verified identity for this account, because the
            service does not report one or its identity settings changed. It
            cannot check that Reconnect account links the same account.
          </Trans>
        </WarningNote>
      )}
      {reconnectRequired && !editing && !nativeApp ? (
        <div>
          <Button
            type="button"
            size="sm"
            isPending={mutation.isPending}
            aria-describedby={reconnectDescription}
            onClick={() => void perform("reconnect")}
          >
            <Trans>Reconnect account</Trans>
          </Button>
        </div>
      ) : null}
      {editing ? (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submitName();
          }}
        >
          {account.needsName ? (
            <FieldHelp>
              <Trans>
                The service did not give a name for this account. Add a name to
                identify it.
              </Trans>
            </FieldHelp>
          ) : null}
          <Field>
            <FieldLabel htmlFor={nameId}>
              <Trans>Account name</Trans>
            </FieldLabel>
            <Input
              ref={nameRef}
              id={nameId}
              name={`oauth-account-${account.id}`}
              value={name}
              readOnly={mutation.isPending}
              autoComplete="off"
              aria-invalid={problem === null ? undefined : true}
              aria-describedby={problem === null ? undefined : nameErrorId}
              onChange={(event) => {
                setName(event.target.value);
                setProblem(null);
              }}
            />
            {problem === null ? null : (
              <FieldError id={nameErrorId}>
                {problem === "empty" ? (
                  <Trans>Enter an account name.</Trans>
                ) : (
                  <Trans>
                    Enter an account name of at most {maxLength} characters.
                  </Trans>
                )}
              </FieldError>
            )}
          </Field>
          <Actions>
            <Button type="submit" size="sm" isPending={mutation.isPending}>
              <Trans>Save account name</Trans>
            </Button>
            {!account.needsName ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={mutation.isPending}
                focusableWhenDisabled
                onClick={() => {
                  flushSync(() => {
                    setName(account.name);
                    setProblem(null);
                    setEditing(false);
                  });
                  menu.triggerRef.current?.focus();
                }}
              >
                <Trans>Cancel</Trans>
              </Button>
            ) : null}
          </Actions>
        </form>
      ) : null}
      <ConfirmDialog
        open={confirmingDisconnect}
        onOpenChange={setConfirmingDisconnect}
        finalFocus={menu.triggerRef}
        title={t`Disconnect ${accountLabel}?`}
        confirmLabel={t`Disconnect account`}
        onConfirm={() => void perform("disconnect")}
      >
        <Trans>
          This deletes local tokens and stops future access. The app attempts
          provider revocation, which can also affect other links that use the
          same service or client grant. Programs may retain copies they already
          received.
        </Trans>
      </ConfirmDialog>
      <StatusMessage
        ref={feedbackRef}
        tone={feedback === "renamed" || feedback === null ? "muted" : "error"}
      >
        {feedback === "renamed" ? <Trans>Account renamed.</Trans> : null}
        {feedback === "changed" ? (
          <Trans>
            This account changed while you were editing it. Check it again and
            retry.
          </Trans>
        ) : null}
        {feedback === "notReady" ? (
          <Trans>
            Finish the client registration before you reconnect this account.
          </Trans>
        ) : null}
        {feedback === "error" ? (
          <Trans>Could not update the account. Try again.</Trans>
        ) : null}
      </StatusMessage>
    </article>
  );
}

function LastErrorText({ error }: { error: OAuthLastError }) {
  switch (error) {
    case "configuration_changed":
      return <Trans>The configuration changed. Reconnect the account.</Trans>;
    case "grant_rejected":
      return (
        <Trans>
          The service rejected the saved authorization. Reconnect the account.
        </Trans>
      );
    case "client_rejected":
      return (
        <Trans>
          The service rejected the client credentials. Check the client ID and
          secret.
        </Trans>
      );
    case "request_rejected":
      return (
        <Trans>
          The service rejected the token request. Check the configuration.
        </Trans>
      );
    case "service_unavailable":
      return (
        <Trans>The service was not available. The next use tries again.</Trans>
      );
    case "token_expired":
      return <Trans>The access token expired. Reconnect the account.</Trans>;
  }
}
