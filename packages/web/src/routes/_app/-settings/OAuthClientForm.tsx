import { useLingui } from "@lingui/react";
import {
  Plural,
  Trans,
  useLingui as useLinguiMacro,
} from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2Icon } from "lucide-react";
import { type ReactNode, useCallback, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Detail, DetailList, Disclosure } from "@/components/layout/item";
import { Actions, ItemSubheading } from "@/components/layout/section";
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

const passwordManagerIgnore = {
  "data-1p-ignore": true,
  "data-lpignore": "true",
  "data-bwignore": true,
  "data-form-type": "other",
};

type Feedback = "saved" | "cleared" | "changed" | "invalid" | "error";
type ClientIdProblem = "empty" | "long";

export function OAuthClientForm({
  integration,
  redirect,
}: {
  integration: OAuthIntegrationDto;
  redirect: ReactNode;
}) {
  const { i18n } = useLingui();
  const { t } = useLinguiMacro();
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
  const [confirmingChange, setConfirmingChange] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const id = useId();
  const headingId = `${id}-heading`;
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
    if (
      accountCount > 0 &&
      integration.clientId !== null &&
      clientId.trim() !== integration.clientId
    ) {
      setConfirmingChange(true);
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
      showFeedback("saved");
      await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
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
    try {
      await client.oauth.clearClientSecret({
        id: integration.id,
        revision: integration.revision,
      });
      clearSensitiveField();
      await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
      showFeedback("cleared");
    } catch (error) {
      const code = oauthErrorCode(error);
      showFeedback(
        code === "OAUTH_CHANGED" || code === "OAUTH_NOT_FOUND"
          ? "changed"
          : "error",
      );
      await queryClient.invalidateQueries({ queryKey: oauthQueryKey });
    } finally {
      submitting.current = false;
    }
  }

  const clientAuth = (
    integration.activeConfiguration ?? integration.pendingConfiguration
  )?.clientAuth;
  const complete =
    integration.clientId !== null &&
    (integration.clientSecretSet || clientAuth === "none");
  const isError =
    feedback === "changed" || feedback === "invalid" || feedback === "error";

  const form = (
    <form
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
          {integration.clientSecretSet ? (
            <Button
              ref={clearRef}
              type="button"
              variant="outline"
              size="icon"
              aria-label={t`Clear client secret`}
              onClick={() => {
                setConfirmingClear(true);
              }}
            >
              <Trash2Icon aria-hidden />
            </Button>
          ) : null}
        </div>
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
      <Actions>
        <Button type="submit" isPending={mutation.isPending}>
          <Trans>Save client settings</Trans>
        </Button>
        <Button
          type="reset"
          variant="outline"
          disabled={mutation.isPending}
          focusableWhenDisabled
        >
          <Trans>Cancel</Trans>
        </Button>
      </Actions>
      <ConfirmDialog
        open={confirmingClear}
        onOpenChange={setConfirmingClear}
        finalFocus={clearRef}
        title={t`Clear the saved client secret?`}
        confirmLabel={t`Clear client secret`}
        onConfirm={() => void clearSecret()}
      >
        <Trans>
          Accounts may stop refreshing until you save a replacement secret.
          Existing tokens and the client ID remain saved.
        </Trans>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmingChange}
        onOpenChange={setConfirmingChange}
        finalFocus={clientIdRef}
        title={t`Change the client ID?`}
        confirmLabel={t`Change client ID`}
        onConfirm={() => void save()}
      >
        <Plural
          value={accountCount}
          one="The linked account is disconnected and must reconnect before the assistant can use it again."
          other="All # linked accounts are disconnected. Each account must reconnect before the assistant can use it again."
        />
      </ConfirmDialog>
    </form>
  );

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <ItemSubheading id={headingId}>
        <Trans>Client registration</Trans>
      </ItemSubheading>
      {complete ? (
        <>
          <DetailList>
            <Detail label={<Trans>Client ID</Trans>}>
              <span className="font-mono text-xs break-all">
                {integration.clientId}
              </span>
            </Detail>
            {integration.clientSecretSet ? (
              <Detail label={<Trans>Client secret</Trans>}>
                <Trans>Saved</Trans>
              </Detail>
            ) : null}
          </DetailList>
          <Disclosure summary={<Trans>Edit client registration</Trans>}>
            {redirect}
            {form}
          </Disclosure>
        </>
      ) : (
        <>
          {redirect}
          {form}
        </>
      )}
      <StatusMessage ref={feedbackRef} tone={isError ? "error" : "muted"}>
        {feedback === "saved" ? <Trans>Client settings saved.</Trans> : null}
        {feedback === "cleared" ? <Trans>Client secret cleared.</Trans> : null}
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
    </section>
  );
}
