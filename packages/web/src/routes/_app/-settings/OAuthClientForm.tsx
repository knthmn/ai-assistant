import { useLingui } from "@lingui/react";
import {
  Plural,
  Trans,
  useLingui as useLinguiMacro,
} from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useId, type RefObject, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldHelp,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  OAuthClientInput,
  type OAuthIntegrationDto,
} from "@/definitions/oauth.defn";
import { oauthErrorCode, oauthQueryKey } from "@/lib/oauthQuery";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import { SettingsDialog } from "./SettingsDialog";

const passwordManagerIgnore = {
  "data-1p-ignore": true,
  "data-lpignore": "true",
  "data-bwignore": true,
  "data-form-type": "other",
};

type Feedback = "changed" | "invalid" | "error";
type ClientIdProblem = "empty" | "long";

export function OAuthClientForm({
  integration,
  onClose,
  statusRef,
  onDone,
}: {
  integration: OAuthIntegrationDto;
  onClose: () => void;
  statusRef: RefObject<HTMLElement | null>;
  onDone: (kind: "saved" | "cleared") => void;
}) {
  const complete = useRef(false);
  const { i18n } = useLingui();
  const { t } = useLinguiMacro();
  const description = integration.description;
  const maxLength = new Intl.NumberFormat(i18n.locale).format(
    OAuthClientInput.shape.clientId.maxLength ?? 0,
  );
  const queryClient = useQueryClient();
  const [clientId, setClientId] = useState(integration.clientId ?? "");
  const [problem, setProblem] = useState<ClientIdProblem | null>(null);
  const [secretProblem, setSecretProblem] = useState<
    "long" | "character" | null
  >(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [replacing, setReplacing] = useState<boolean | null>(null);
  const disconnects =
    integration.accounts.length > 0 &&
    integration.clientId !== null &&
    clientId.trim() !== integration.clientId;
  const [confirmingClear, setConfirmingClear] = useState(false);
  const id = useId();
  const [clearing, setClearing] = useState(false);
  const clientIdInputId = `${id}-client-id`;
  const clientIdErrorId = `${id}-client-id-error`;
  const secretInputId = `${id}-secret`;
  const secretHelpId = `${id}-secret-help`;
  const secretErrorId = `${id}-secret-error`;
  const secretMaxLength = new Intl.NumberFormat(i18n.locale).format(
    OAuthClientInput.shape.clientSecret.unwrap().maxLength ?? 0,
  );
  const clientIdRef = useRef<HTMLInputElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  const secretRef = useRef<HTMLInputElement | null>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const submitting = useRef(false);
  const accountCount = integration.accounts.length;
  const mutation = useMutation({
    mutationFn: (input: { clientId: string; clientSecret?: string }) =>
      client.oauth.setClient({
        id: integration.id,
        revision: integration.revision,
        ...input,
      }),
    gcTime: 0,
  });

  function clearSensitiveField() {
    if (secretRef.current !== null) secretRef.current.value = "";
  }

  const attachSecret = useCallback((input: HTMLInputElement) => {
    secretRef.current = input;
    return () => {
      input.value = "";
      if (secretRef.current === input) secretRef.current = null;
    };
  }, []);

  function showFeedback(next: Feedback) {
    flushSync(() => {
      setFeedback(next);
    });
    feedbackRef.current?.focus();
  }

  function submit() {
    if (submitting.current || mutation.isPending) return;
    if (!OAuthClientInput.shape.clientId.safeParse(clientId).success) {
      flushSync(() => {
        setProblem(clientId.trim() === "" ? "empty" : "long");
        setFeedback(null);
      });
      clientIdRef.current?.focus();
      return;
    }
    const secret = secretRef.current?.value ?? "";
    if (
      // bearer:disable javascript_lang_observable_timing
      secret !== "" &&
      (!OAuthClientInput.shape.clientSecret.safeParse(secret).success ||
        secret.includes("\0"))
    ) {
      flushSync(() => {
        setSecretProblem(secret.includes("\0") ? "character" : "long");
        setFeedback(null);
      });
      secretRef.current?.focus();
      return;
    }
    const replace = integration.clientSecretSet && secret.length > 0;
    if (disconnects || replace) {
      setReplacing(replace);
      return;
    }
    void save();
  }

  async function save() {
    if (submitting.current) return;
    submitting.current = true;
    setFeedback(null);
    const secret = secretRef.current?.value ?? "";
    try {
      await mutation.mutateAsync({
        clientId: clientId.trim(),
        // bearer:disable javascript_lang_observable_timing
        ...(secret === "" ? {} : { clientSecret: secret }),
      });
      clearSensitiveField();
      setClientId(clientId.trim());
      await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
      complete.current = true;
      onDone("saved");
    } catch (error) {
      const code = oauthErrorCode(error);
      showFeedback(
        code === "OAUTH_CHANGED" || code === "OAUTH_NOT_FOUND"
          ? "changed"
          : code === "OAUTH_INVALID"
            ? "invalid"
            : "error",
      );
      if (code === "OAUTH_CHANGED" || code === "OAUTH_NOT_FOUND") {
        await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
      }
    } finally {
      mutation.reset();
      submitting.current = false;
    }
  }

  async function clearSecret() {
    if (submitting.current) return;
    submitting.current = true;
    setFeedback(null);
    setClearing(true);
    try {
      await client.oauth.clearClientSecret({
        id: integration.id,
        revision: integration.revision,
      });
      clearSensitiveField();
      await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
      complete.current = true;
      onDone("cleared");
    } catch (error) {
      const code = oauthErrorCode(error);
      showFeedback(
        code === "OAUTH_CHANGED" || code === "OAUTH_NOT_FOUND"
          ? "changed"
          : "error",
      );
      await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
    } finally {
      setClearing(false);
      submitting.current = false;
    }
  }

  const config =
    integration.activeConfiguration ?? integration.pendingConfiguration;
  const destinations =
    config && config.clientAuth !== "none"
      ? [config.tokenEndpoint, config.revocationEndpoint]
          .filter(Boolean)
          .join(", ")
      : null;
  const isError =
    feedback === "changed" || feedback === "invalid" || feedback === "error";

  const form = (
    <form
      id={id}
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onReset={() => {
        setClientId(integration.clientId ?? "");
        clearSensitiveField();
        setProblem(null);
        setSecretProblem(null);
        setFeedback(null);
      }}
    >
      <Field>
        <FieldLabel htmlFor={clientIdInputId}>
          <Trans>Client ID</Trans>
        </FieldLabel>
        <Input
          ref={clientIdRef}
          id={clientIdInputId}
          name={`oauth-client-${integration.key}`}
          value={clientId}
          readOnly={mutation.isPending}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={problem === null ? undefined : true}
          aria-describedby={problem === null ? undefined : clientIdErrorId}
          {...passwordManagerIgnore}
          onChange={(event) => {
            setClientId(event.target.value);
            setProblem(null);
          }}
        />
        {problem === null ? null : (
          <FieldError id={clientIdErrorId}>
            {problem === "empty" ? (
              <Trans>Enter the client ID.</Trans>
            ) : (
              <Trans>
                Enter a client ID of at most {maxLength} characters.
              </Trans>
            )}
          </FieldError>
        )}
      </Field>
      <Field>
        <FieldLabel htmlFor={secretInputId}>
          <Trans>Client secret</Trans>
        </FieldLabel>
        <FieldHelp id={secretHelpId}>
          {integration.clientSecretSet ? (
            <Trans>
              A client secret is saved. Leave this blank to keep it.
            </Trans>
          ) : (
            <Trans>
              Enter the client secret if this client authentication method
              requires one.
            </Trans>
          )}
          {destinations &&
            (integration.activeConfiguration ? (
              <Trans> Sent to {destinations}.</Trans>
            ) : (
              <Trans>
                {" "}
                If approved, the service will receive it at {destinations}.
              </Trans>
            ))}
        </FieldHelp>
        <div className="flex items-center gap-2">
          <Input
            ref={attachSecret}
            className="min-w-0 flex-1"
            id={secretInputId}
            name={`oauth-credential-${integration.key}`}
            type="password"
            placeholder={integration.clientSecretSet ? "••••••••" : undefined}
            readOnly={mutation.isPending}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={secretProblem === null ? undefined : true}
            aria-describedby={
              secretProblem === null
                ? secretHelpId
                : `${secretHelpId} ${secretErrorId}`
            }
            {...passwordManagerIgnore}
            onChange={() => {
              setSecretProblem(null);
            }}
          />
        </div>
        {integration.clientSecretSet ? (
          <Button
            ref={clearRef}
            type="button"
            variant="ghost"
            className="self-start text-destructive"
            aria-label={t`Clear client secret`}
            onClick={() => {
              setConfirmingClear(true);
            }}
          >
            <Trans>Clear client secret</Trans>
          </Button>
        ) : null}
        {secretProblem === null ? null : (
          <FieldError id={secretErrorId}>
            {secretProblem === "long" ? (
              <Trans>
                Enter a client secret of at most {secretMaxLength} characters.
              </Trans>
            ) : (
              <Trans>
                The client secret contains a character that is not allowed.
                Paste it again from the service.
              </Trans>
            )}
          </FieldError>
        )}
      </Field>
      <ConfirmDialog
        open={confirmingClear}
        onOpenChange={setConfirmingClear}
        finalFocus={clearRef}
        title={t`Clear the client secret of ${description}?`}
        confirmLabel={t`Clear client secret`}
        onConfirm={() => void clearSecret()}
      >
        <Trans>
          Accounts may stop refreshing until you save a replacement secret.
          Existing tokens and the client ID remain saved.
        </Trans>
      </ConfirmDialog>
      <ConfirmDialog
        open={replacing !== null}
        onOpenChange={(open) => {
          if (!open) setReplacing(null);
        }}
        finalFocus={disconnects ? clientIdRef : secretRef}
        title={
          replacing
            ? t`Replace the client secret of ${description}?`
            : t`Change the client ID of ${description}?`
        }
        confirmLabel={
          replacing ? t`Replace client secret` : t`Change client ID`
        }
        onConfirm={() => void save()}
      >
        {replacing && (
          <Trans>
            The saved client secret will be overwritten and cannot be
            restored.{" "}
          </Trans>
        )}
        {disconnects && (
          <Plural
            value={accountCount}
            one="The linked account is disconnected and must reconnect before the assistant can use it again."
            other="All # linked accounts are disconnected. Each account must reconnect before the assistant can use it again."
          />
        )}
      </ConfirmDialog>
    </form>
  );

  return (
    <SettingsDialog
      title={t`Client of ${description}`}
      onClose={onClose}
      finalFocus={() => (complete.current ? statusRef.current : null)}
      busy={mutation.isPending || clearing}
      footer={
        <>
          <Button
            variant="outline"
            disabled={mutation.isPending || clearing}
            onClick={onClose}
          >
            <Trans>Cancel</Trans>
          </Button>
          <Button
            form={id}
            type="submit"
            isPending={mutation.isPending || clearing}
          >
            <Trans>Save</Trans>
          </Button>
        </>
      }
    >
      {form}
      <StatusMessage ref={feedbackRef} tone={isError ? "error" : "muted"}>
        {feedback === "changed" ? (
          <Trans>
            This OAuth integration changed while you were editing it. Check it
            again and retry.
          </Trans>
        ) : null}
        {feedback === "invalid" ? (
          <Trans>
            The app did not accept the client settings. Check the client ID and
            the client secret.
          </Trans>
        ) : null}
        {feedback === "error" ? (
          <Trans>Could not save the client settings. Try again.</Trans>
        ) : null}
      </StatusMessage>
    </SettingsDialog>
  );
}
