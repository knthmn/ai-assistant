import { useLingui } from "@lingui/react";
import { Trans, useLingui as useLinguiMacro } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import {
  type OAuthAccountDto,
  type OAuthLastError,
  OAuthRenameInput,
} from "@/definitions/oauth.defn";
import { oauthErrorCode, oauthQueryKey } from "@/lib/oauthQuery";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import { WarningNote } from "./SettingsWarning";

export type OAuthAccountOutcome = "disconnected" | "revocation" | "missing";

type Feedback = "renamed" | "changed" | "notReady" | "error";
type NameProblem = "empty" | "long";

const nameInputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-base outline-none read-only:opacity-50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive";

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
  const renameRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  const headingId = `${id}-heading`;
  const nameId = `${id}-name`;
  const nameErrorId = `${id}-name-error`;
  const reconnectNoteId = `${id}-reconnect-note`;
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

  return (
    <article
      aria-labelledby={headingId}
      className="flex flex-col gap-4 rounded-lg border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h5 id={headingId} className="font-medium break-words">
          {account.name === "" ? <Trans>Unnamed account</Trans> : account.name}
        </h5>
        <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs break-all text-foreground">
          {account.ref}
        </code>
      </div>
      {account.needsName ? (
        <p className="text-sm text-pretty text-muted-foreground">
          <Trans>
            This service did not provide an account name. Add a name so you can
            identify this account later.
          </Trans>
        </p>
      ) : null}
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-muted-foreground">
          <Trans>Status</Trans>
        </dt>
        <dd>
          {account.status === "connected" ? (
            <Trans>Connected</Trans>
          ) : (
            <Trans>Reconnect required</Trans>
          )}
        </dd>
        <dt className="text-muted-foreground">
          <Trans>Granted scopes</Trans>
        </dt>
        <dd className="break-words">
          {account.grantedScopes.length === 0 ? (
            <Trans>None</Trans>
          ) : (
            account.grantedScopes.join(", ")
          )}
        </dd>
        <dt className="text-muted-foreground">
          <Trans>Missing requested scopes</Trans>
        </dt>
        <dd className="break-words">
          {account.missingScopes.length === 0 ? (
            <Trans>None</Trans>
          ) : (
            account.missingScopes.join(", ")
          )}
        </dd>
        {account.lastError === null ? null : (
          <>
            <dt className="text-muted-foreground">
              <Trans>Last error</Trans>
            </dt>
            <dd className="break-words">
              <LastErrorText error={account.lastError} />
              {lastErrorAt === null ? null : ` (${lastErrorAt})`}
            </dd>
          </>
        )}
      </dl>
      {editing ? (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submitName();
          }}
        >
          <div className="flex flex-col gap-2">
            <label htmlFor={nameId} className="font-medium">
              <Trans>Account name</Trans>
            </label>
            <input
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
              className={nameInputClass}
            />
            {problem === null ? null : (
              <p id={nameErrorId} className="text-sm text-destructive">
                {problem === "empty" ? (
                  <Trans>Enter an account name.</Trans>
                ) : (
                  <Trans>
                    Enter an account name of at most {maxLength} characters.
                  </Trans>
                )}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" isPending={mutation.isPending}>
              <Trans>Save account name</Trans>
            </Button>
            {!account.needsName ? (
              <Button
                type="button"
                variant="outline"
                disabled={mutation.isPending}
                focusableWhenDisabled
                onClick={() => {
                  flushSync(() => {
                    setName(account.name);
                    setProblem(null);
                    setEditing(false);
                  });
                  renameRef.current?.focus();
                }}
              >
                <Trans>Cancel</Trans>
              </Button>
            ) : null}
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          {account.identityVerified ? null : (
            <WarningNote id={reconnectNoteId}>
              <Trans>
                The app has no verified identity for this account, because the
                service does not report one or its identity settings changed. It
                cannot check that Reconnect account links the same account. Sign
                in with the same account at the service.
              </Trans>
            </WarningNote>
          )}
          <div className="flex flex-wrap gap-3">
            <Button
              ref={renameRef}
              type="button"
              variant="outline"
              onClick={() => {
                flushSync(() => {
                  setName(account.name);
                  setEditing(true);
                  setFeedback(null);
                });
                nameRef.current?.focus();
              }}
            >
              <Trans>Rename account</Trans>
            </Button>
            <Button
              type="button"
              variant="outline"
              isPending={mutation.isPending}
              aria-describedby={
                account.identityVerified ? undefined : reconnectNoteId
              }
              onClick={() => void perform("reconnect")}
            >
              <Trans>Reconnect account</Trans>
            </Button>
            <ConfirmDialog
              trigger={<Button type="button" variant="outline" />}
              triggerLabel={t`Disconnect account`}
              title={t`Disconnect ${accountLabel}?`}
              confirmLabel={t`Disconnect account`}
              onConfirm={() => void perform("disconnect")}
            >
              <Trans>
                This deletes local tokens and stops future access. The app
                attempts provider revocation, which can also affect other links
                that use the same service or client grant. Programs may retain
                copies they already received.
              </Trans>
            </ConfirmDialog>
          </div>
        </div>
      )}
      <p
        ref={feedbackRef}
        tabIndex={-1}
        role="status"
        className={
          feedback === "renamed" || feedback === null
            ? "text-sm text-muted-foreground outline-none"
            : "text-sm text-destructive outline-none"
        }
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
      </p>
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
