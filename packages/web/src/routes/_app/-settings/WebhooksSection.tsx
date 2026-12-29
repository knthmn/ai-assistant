import { useLingui } from "@lingui/react";
import {
  Plural,
  Trans,
  useLingui as useLinguiMacro,
} from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type RefObject, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { CopyableValue } from "@/components/layout/copyable-value";
import {
  EmptyState,
  LoadState,
  StatusMessage,
} from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldHelp,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  findWebhookSecretProblem,
  WEBHOOK_SECRET_MAX_LENGTH,
  WEBHOOK_SECRET_MIN_LENGTH,
  type WebhookDto,
  type WebhookListDto,
  type WebhookSecretProblem,
  webhookSecretProblems,
} from "@/definitions/webhook.defn";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import { SettingsDialog, Attention, Part, Facts } from "./SettingsDialog";
import {
  SettingsList,
  SettingsRow,
  SettingsSection,
  RowText,
} from "./SettingsList";
import { needsSignature, webhooksQuery } from "./settingsQueries";
import {
  type Removal,
  RemovalStatus,
  useFormatNumber,
  useRemovalStatus,
} from "./settingsShared";

const queryKey = webhooksQuery.queryKey;
export function WebhooksSection() {
  const { t } = useLinguiMacro();
  const webhooks = useQuery(webhooksQuery);
  const removal = useRemovalStatus();
  const headingRef = useRef<HTMLHeadingElement>(null);

  const [selected, setSelected] = useState<string | null>(null);
  const current = webhooks.data?.find((w) => w.id === selected);
  async function retry() {
    const result = await webhooks.refetch();
    if (!result.isError) headingRef.current?.focus();
  }

  return (
    <SettingsSection headingRef={headingRef} title={t`Webhooks`}>
      <RemovalStatus
        removal={removal.removal}
        statusRef={removal.ref}
        deleted={<Trans>Webhook deleted.</Trans>}
        missing={<Trans>The webhook was already deleted.</Trans>}
      />
      {webhooks.data === undefined ? (
        <LoadState
          failed={webhooks.isError}
          retrying={webhooks.isFetching}
          onRetry={() => void retry()}
          loading={<Trans>Loading webhooks…</Trans>}
          error={<Trans>Could not load the webhooks. Try again.</Trans>}
        />
      ) : webhooks.data.length === 0 ? (
        <EmptyState>
          <Trans>
            There are no webhooks yet. When you ask the assistant to react to
            events from another service, it creates a webhook, and it is listed
            here.
          </Trans>
        </EmptyState>
      ) : (
        <SettingsList
          items={webhooks.data.toSorted(
            (a, b) => Number(needsSignature(b)) - Number(needsSignature(a)),
          )}
          find={t`Find a webhook`}
          text={(w) => [w.name, w.purpose].join(" ")}
          filter={{ label: t`Missing secret`, matches: needsSignature }}
        >
          {(webhook) => (
            <WebhookRow
              onOpen={() => {
                setSelected(webhook.id);
              }}
              key={webhook.id}
              webhook={webhook}
              onRemoved={removal.announce}
            />
          )}
        </SettingsList>
      )}
      {current && (
        <WebhookDialog
          key={current.id}
          webhook={current}
          headingRef={headingRef}
          onClose={() => {
            setSelected(null);
          }}
          onRemoved={(kind) => {
            setSelected(null);
            removal.announce(kind);
          }}
        />
      )}
    </SettingsSection>
  );
}
type Feedback = "copied" | "copy-failed" | "delete-failed";

type SecretAction = { kind: "set"; value: string } | { kind: "delete" };

type SecretProblem = WebhookSecretProblem | "server";

const passwordManagerIgnore = {
  "data-1p-ignore": true,
  "data-lpignore": "true",
  "data-bwignore": true,
  "data-form-type": "other",
};

type WebhookProps = { webhook: WebhookDto; onRemoved: (kind: Removal) => void };
function useWebhookActions({ webhook, onRemoved }: WebhookProps) {
  const { i18n } = useLingui();
  const { t } = useLinguiMacro();
  const queryClient = useQueryClient();
  const name = webhook.name;
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const submittingRef = useRef(false);
  const formatDate = (date: Date) =>
    new Intl.DateTimeFormat(i18n.locale, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  const remove = useMutation({
    mutationFn: () => client.webhook.delete({ id: webhook.id }),
    gcTime: 0,
  });
  async function finishRemoval(kind: Removal) {
    await queryClient.invalidateQueries({ queryKey, exact: true });
    onRemoved(kind);
  }

  async function deleteWebhook() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setFeedback(null);
    try {
      await remove.mutateAsync();
      await finishRemoval("deleted");
    } catch (error) {
      if (error instanceof ORPCError && error.code === "WEBHOOK_NOT_FOUND") {
        await finishRemoval("missing");
        return;
      }
      setFeedback("delete-failed");
    } finally {
      remove.reset();
      submittingRef.current = false;
    }
  }

  async function copyUrl() {
    flushSync(() => {
      setFeedback(null);
    });
    try {
      await navigator.clipboard.writeText(webhook.url);
      setFeedback("copied");
    } catch {
      setFeedback("copy-failed");
    }
  }

  const lastRequestAt =
    webhook.lastRequestAt === null ? null : formatDate(webhook.lastRequestAt);
  const last =
    lastRequestAt === null
      ? t`No requests yet`
      : t`Last request ${lastRequestAt}`;
  const failure = (
    <StatusMessage
      tone={feedback === "copied" || !feedback ? "muted" : "error"}
    >
      {feedback === "copied" ? (
        <Trans>Address copied.</Trans>
      ) : feedback === "copy-failed" ? (
        <Trans>
          Could not copy the address. Open the details and copy it manually.
        </Trans>
      ) : feedback === "delete-failed" ? (
        <Trans>Could not delete the webhook. Try again.</Trans>
      ) : null}
    </StatusMessage>
  );
  const confirm = () => {
    if (!remove.isPending) setConfirmingDelete(true);
  };
  const confirmation = (
    <ConfirmDialog
      open={confirmingDelete}
      onOpenChange={setConfirmingDelete}
      title={t`Delete the webhook ${name}?`}
      confirmLabel={t`Delete webhook`}
      onConfirm={() => void deleteWebhook()}
    >
      <Trans>
        The address stops working at once, and the stored requests are removed.
        The service that calls it gets an error.
      </Trans>
    </ConfirmDialog>
  );
  return {
    copyUrl,
    failure,
    confirm,
    confirmation,
    last,
    lastRequestAt,
    formatDate,
    removing: remove.isPending,
  };
}
function WebhookRow({
  webhook,
  onRemoved,
  onOpen,
}: WebhookProps & { onOpen: () => void }) {
  const { t } = useLinguiMacro();
  const name = webhook.name;
  const needsSecret = needsSignature(webhook);
  const { copyUrl, failure, confirm, confirmation, last, removing } =
    useWebhookActions({ webhook, onRemoved });
  return (
    <SettingsRow
      name={name}
      onOpen={() => {
        onOpen();
      }}
      menuItems={[
        {
          label: t`Copy address`,
          onClick: () => void copyUrl(),
          opensDialog: false,
        },
        {
          label: t`Delete webhook`,
          disabled: removing,
          destructive: true,
          onClick: confirm,
        },
      ]}
      action={
        needsSecret ? (
          <Button
            variant="outline"
            aria-label={t`Enter secret for ${name}`}
            className="pointer-coarse:h-11"
            onClick={() => {
              onOpen();
            }}
          >
            <Trans>Enter secret</Trans>
          </Button>
        ) : null
      }
    >
      <RowText>{webhook.purpose}</RowText>
      <RowText>{last}</RowText>
      {needsSecret && (
        <Attention>
          <Trans>Needs a signing secret</Trans>
        </Attention>
      )}
      {failure}
      {confirmation}
    </SettingsRow>
  );
}
function WebhookDialog({
  webhook: fetched,
  onRemoved,
  onClose: close,
  headingRef,
}: WebhookProps & {
  onClose: () => void;
  headingRef: RefObject<HTMLElement | null>;
}) {
  const { t } = useLinguiMacro();
  const queryClient = useQueryClient();
  const formatNumber = useFormatNumber();
  const fetchedKey = `${String(fetched.secretSet)}:${fetched.secretSetAt?.getTime().toString() ?? "none"}`;
  const [local, setLocal] = useState<{
    fetchedKey: string;
    webhook: WebhookDto | null;
  }>({ fetchedKey, webhook: null });
  if (local.fetchedKey !== fetchedKey) {
    setLocal({ fetchedKey, webhook: null });
  }
  const webhook =
    local.webhook === null
      ? fetched
      : {
          ...fetched,
          secretSet: local.webhook.secretSet,
          secretSetAt: local.webhook.secretSetAt,
        };
  const [value, setValue] = useState("");
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<SecretProblem | null>(null);
  const [secretStatus, setSecretStatus] = useState<
    "saved" | "deleted" | "error" | null
  >(null);
  const [confirmingDeleteSecret, setConfirmingDeleteSecret] = useState(false);
  const secretSubmittingRef = useRef(false);
  const signatureChanged = useRef(false);

  const [confirmingReplace, setConfirmingReplace] = useState(false);
  const replaceRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();

  const valueId = `${id}-secret`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const name = webhook.name;
  const {
    copyUrl,
    failure,
    confirm,
    confirmation,
    last,
    lastRequestAt,
    formatDate,
    removing,
  } = useWebhookActions({ webhook, onRemoved });
  const secretMutation = useMutation({
    mutationFn: (action: SecretAction) =>
      action.kind === "set"
        ? client.webhook.setSecret({ id: webhook.id, value: action.value })
        : client.webhook.deleteSecret({ id: webhook.id }),
    gcTime: 0,
  });

  async function performSecret(action: SecretAction) {
    if (secretSubmittingRef.current) return;
    secretSubmittingRef.current = true;
    setSecretStatus(null);
    try {
      const updated = await secretMutation.mutateAsync(action);
      signatureChanged.current = true;
      queryClient.setQueryData<WebhookListDto>(queryKey, (current) =>
        current?.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
      flushSync(() => {
        setLocal({ fetchedKey, webhook: updated });
        setValue("");
        setProblem(null);
        setEditing(false);
        setSecretStatus(action.kind === "set" ? "saved" : "deleted");
      });
      if (action.kind === "set") replaceRef.current?.focus();
      else inputRef.current?.focus();
    } catch (error) {
      if (
        error instanceof ORPCError &&
        (error.code === "INVALID_WEBHOOK_SECRET" ||
          error.code === "BAD_REQUEST")
      ) {
        flushSync(() => {
          setProblem(serverProblem(error));
        });
        inputRef.current?.focus();
        return;
      }
      if (
        error instanceof ORPCError &&
        (error.code === "SECRET_MANAGED_BY_AGENT" ||
          error.code === "WEBHOOK_NOT_FOUND")
      ) {
        setValue("");
        void queryClient.invalidateQueries({ queryKey });
      }
      setSecretStatus("error");
    } finally {
      secretMutation.reset();
      secretSubmittingRef.current = false;
    }
  }

  function submitSecret() {
    if (secretSubmittingRef.current || secretMutation.isPending) return;
    const found = findWebhookSecretProblem(value);
    if (found !== undefined) {
      flushSync(() => {
        setProblem(found);
        setSecretStatus(null);
      });
      inputRef.current?.focus();
      return;
    }
    if (webhook.secretSet) setConfirmingReplace(true);
    else void performSecret({ kind: "set", value });
  }

  const userSecret = webhook.secretSource === "user";

  const showSecretForm = userSecret && (editing || !webhook.secretSet);
  const created = formatDate(webhook.createdAt);
  const requestCount = formatNumber(webhook.requestCount);

  const busy = secretMutation.isPending || removing;
  return (
    <SettingsDialog
      title={name}
      finalFocus={() => (signatureChanged.current ? headingRef.current : null)}
      onClose={close}
      busy={busy}
      footer={
        <>
          <Button
            variant="ghost"
            className="-ms-2.5 me-auto text-destructive"
            disabled={busy}
            onClick={confirm}
          >
            <Trans>Delete webhook</Trans>
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (editing) {
                flushSync(() => {
                  setEditing(false);
                  setProblem(null);
                  setValue("");
                });
                replaceRef.current?.focus();
              } else close();
            }}
          >
            {showSecretForm ? t`Cancel` : t`Close`}
          </Button>
          {showSecretForm && (
            <Button
              type="submit"
              form={id}
              isPending={secretMutation.isPending}
            >
              <Trans>Save secret</Trans>
            </Button>
          )}
        </>
      }
    >
      {confirmation}
      <p>{webhook.purpose}</p>
      <Part title={t`Address`}>
        <CopyableValue
          value={webhook.url}
          copyLabel={t`Copy address`}
          onCopy={() => void copyUrl()}
        />
        <p className="text-muted-foreground">
          <Trans>
            Anyone who knows this address can call it. Share it only with the
            service it is for.
          </Trans>
        </p>
        {failure}
      </Part>
      {showSecretForm ? (
        <form
          id={id}
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submitSecret();
          }}
        >
          <Field>
            <FieldLabel htmlFor={valueId}>
              {webhook.secretSet ? (
                <Trans>New signing secret</Trans>
              ) : (
                <Trans>Signing secret</Trans>
              )}
            </FieldLabel>
            <FieldHelp id={helpId}>
              <Trans>
                Copy it from the settings of the service that calls this
                webhook. The webhook uses it to check that requests come from
                that service. It is never shown again.
              </Trans>
            </FieldHelp>
            <Input
              ref={inputRef}
              id={valueId}
              name={`webhook-secret-${webhook.name}`}
              type="password"
              value={value}
              placeholder={webhook.secretSet ? "••••••••" : undefined}
              readOnly={secretMutation.isPending}
              aria-describedby={
                problem === null ? helpId : `${errorId} ${helpId}`
              }
              aria-invalid={problem === null ? undefined : true}
              autoComplete="off"
              spellCheck={false}
              {...passwordManagerIgnore}
              onChange={(event) => {
                setValue(event.target.value);
                setProblem(null);
                setSecretStatus(null);
              }}
            />
            <div aria-live="polite">
              {problem === null ? null : (
                <FieldError id={errorId}>
                  <SecretProblemText problem={problem} />
                </FieldError>
              )}
            </div>
          </Field>
        </form>
      ) : (
        <Part
          title={t`Signing secret`}
          extra={
            userSecret && (
              <div className="flex gap-2">
                <Button
                  ref={replaceRef}
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    flushSync(() => {
                      setEditing(true);
                      setSecretStatus(null);
                    });
                    inputRef.current?.focus();
                  }}
                >
                  <Trans>Replace secret</Trans>
                </Button>
                <Button
                  variant="ghost"
                  className="text-destructive"
                  disabled={busy}
                  onClick={() => {
                    setConfirmingDeleteSecret(true);
                  }}
                >
                  <Trans>Delete secret</Trans>
                </Button>
              </div>
            )
          }
        >
          <SecretStatus webhook={webhook} formatDate={formatDate} />
        </Part>
      )}
      <ConfirmDialog
        open={confirmingDeleteSecret}
        onOpenChange={setConfirmingDeleteSecret}
        title={t`Delete the signing secret of ${name}?`}
        confirmLabel={t`Delete secret`}
        onConfirm={() => void performSecret({ kind: "delete" })}
      >
        <Trans>
          The webhook can no longer check signatures until you enter the secret
          again.
        </Trans>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmingReplace}
        onOpenChange={setConfirmingReplace}
        title={t`Replace the signing secret of ${name}?`}
        confirmLabel={t`Replace secret`}
        onConfirm={() => void performSecret({ kind: "set", value })}
      >
        <Trans>The saved signing secret will be overwritten.</Trans>
      </ConfirmDialog>
      <StatusMessage tone={secretStatus === "error" ? "error" : "muted"}>
        {secretStatus === "saved" ? (
          <Trans>Secret saved.</Trans>
        ) : secretStatus === "deleted" ? (
          <Trans>Secret deleted.</Trans>
        ) : secretStatus === "error" ? (
          <Trans>Could not update the secret. Try again.</Trans>
        ) : null}
      </StatusMessage>

      <Facts
        rows={[
          [
            t`Requests`,
            <Plural
              key="count"
              value={webhook.requestCount}
              one={`${requestCount} request`}
              other={`${requestCount} requests`}
            />,
          ],
          [t`Last request`, lastRequestAt ?? last],
          [t`Created`, created],
        ]}
      />
    </SettingsDialog>
  );
}
function SecretStatus({
  webhook,
  formatDate,
}: {
  webhook: WebhookDto;
  formatDate: (date: Date) => string;
}) {
  switch (webhook.secretSource) {
    case "none":
      return <Trans>No signing secret.</Trans>;
    case "agent":
      return <Trans>The assistant manages the signing secret.</Trans>;
    case "user": {
      if (webhook.secretSetAt === null) return null;
      const setAt = formatDate(webhook.secretSetAt);
      return <Trans>Signing secret set on {setAt}.</Trans>;
    }
  }
}

function serverProblem(error: unknown): SecretProblem {
  const data: unknown = error instanceof ORPCError ? error.data : undefined;
  if (
    typeof data === "object" &&
    data !== null &&
    "problem" in data &&
    typeof data.problem === "string" &&
    (webhookSecretProblems as readonly string[]).includes(data.problem)
  ) {
    return data.problem as WebhookSecretProblem;
  }
  return "server";
}

function SecretProblemText({ problem }: { problem: SecretProblem }) {
  const min = WEBHOOK_SECRET_MIN_LENGTH;
  const max = WEBHOOK_SECRET_MAX_LENGTH;
  switch (problem) {
    case "empty":
      return <Trans>Enter the signing secret.</Trans>;
    case "short":
      return <Trans>Enter a secret of at least {min} characters.</Trans>;
    case "long":
      return <Trans>Enter a secret of at most {max} characters.</Trans>;
    case "server":
      return (
        <Trans>The app did not accept this secret. Check it and retry.</Trans>
      );
  }
}
