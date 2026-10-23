import { useLingui } from "@lingui/react";
import {
  Plural,
  Trans,
  useLingui as useLinguiMacro,
} from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  Actions,
  CollapsibleItem,
  EmptyState,
  Field,
  FieldError,
  FieldHelp,
  FieldLabel,
  ItemList,
  ItemMenu,
  useItemMenu,
  LoadState,
  SettingsSection,
  StatusBadge,
  StatusMessage,
} from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MenuItem, MenuSeparator } from "@/components/ui/menu";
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
import {
  type Removal,
  RemovalStatus,
  useFormatNumber,
  useRemovalStatus,
} from "./settingsShared";

const queryKey = ["webhooks"] as const;

export function WebhooksSection() {
  const webhooks = useQuery({
    queryKey,
    queryFn: () => client.webhook.list(),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const removal = useRemovalStatus();
  const headingRef = useRef<HTMLHeadingElement>(null);

  async function retry() {
    const result = await webhooks.refetch();
    if (!result.isError) headingRef.current?.focus();
  }

  return (
    <SettingsSection
      headingRef={headingRef}
      title={<Trans>Webhooks</Trans>}
      description={
        <Trans>
          Web addresses that outside services call to wake the assistant. Anyone
          who knows an address can call it, so share it only with the service it
          is for.
        </Trans>
      }
    >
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
        <ItemList>
          {webhooks.data.map((webhook) => (
            <li key={webhook.id}>
              <WebhookItem
                webhook={webhook}
                onRemoved={(kind) => {
                  removal.announce(kind);
                }}
              />
            </li>
          ))}
        </ItemList>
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

function WebhookItem({
  webhook: fetched,
  onRemoved,
}: {
  webhook: WebhookDto;
  onRemoved: (kind: Removal) => void;
}) {
  const { i18n } = useLingui();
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
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [value, setValue] = useState("");
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<SecretProblem | null>(null);
  const [secretStatus, setSecretStatus] = useState<
    "saved" | "deleted" | "error" | null
  >(null);
  const [confirmingDeleteSecret, setConfirmingDeleteSecret] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const submittingRef = useRef(false);
  const secretSubmittingRef = useRef(false);
  const menu = useItemMenu();
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const headingId = `${id}-name`;
  const valueId = `${id}-secret`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const name = webhook.name;
  const formatDate = (date: Date) =>
    new Intl.DateTimeFormat(i18n.locale, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  const remove = useMutation({
    mutationFn: () => client.webhook.delete({ id: webhook.id }),
    gcTime: 0,
  });
  const secretMutation = useMutation({
    mutationFn: (action: SecretAction) =>
      action.kind === "set"
        ? client.webhook.setSecret({ id: webhook.id, value: action.value })
        : client.webhook.deleteSecret({ id: webhook.id }),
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

  async function performSecret(action: SecretAction) {
    if (secretSubmittingRef.current) return;
    secretSubmittingRef.current = true;
    setSecretStatus(null);
    try {
      const updated = await secretMutation.mutateAsync(action);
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
      if (action.kind === "set") menu.triggerRef.current?.focus();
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
    void performSecret({ kind: "set", value });
  }

  const userSecret = webhook.secretSource === "user";
  const needsSecret = userSecret && !webhook.secretSet;
  const showSecretForm = userSecret && (editing || !webhook.secretSet);
  const lastRequestAt =
    webhook.lastRequestAt === null ? null : formatDate(webhook.lastRequestAt);
  const created = formatDate(webhook.createdAt);
  const requestCount = formatNumber(webhook.requestCount);

  return (
    <CollapsibleItem
      titleId={headingId}
      title={webhook.name}
      mono
      status={
        needsSecret ? (
          <StatusBadge tone="attention">
            <Trans>Needs a signing secret</Trans>
          </StatusBadge>
        ) : (
          <span className="text-sm text-muted-foreground">
            {lastRequestAt === null ? (
              <Trans>No requests yet</Trans>
            ) : (
              <Trans>Last request {lastRequestAt}</Trans>
            )}
          </span>
        )
      }
      attention={needsSecret || editing}
      menu={
        <>
          <ItemMenu label={t`Actions for ${name}`} control={menu}>
            {userSecret && webhook.secretSet ? (
              <>
                {editing ? null : (
                  <MenuItem
                    disabled={secretMutation.isPending}
                    onClick={() => {
                      menu.focusOnClose(inputRef);
                      flushSync(() => {
                        setEditing(true);
                        setSecretStatus(null);
                      });
                    }}
                  >
                    <Trans>Replace secret</Trans>
                  </MenuItem>
                )}
                <MenuItem
                  variant="destructive"
                  disabled={secretMutation.isPending}
                  onClick={() => {
                    menu.focusOnClose("none");
                    setConfirmingDeleteSecret(true);
                  }}
                >
                  <Trans>Delete secret</Trans>
                </MenuItem>
                <MenuSeparator />
              </>
            ) : null}
            <MenuItem
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                menu.focusOnClose("none");
                setConfirmingDelete(true);
              }}
            >
              <Trans>Delete webhook</Trans>
            </MenuItem>
          </ItemMenu>
          <ConfirmDialog
            open={confirmingDeleteSecret}
            onOpenChange={setConfirmingDeleteSecret}
            finalFocus={menu.triggerRef}
            title={t`Delete the signing secret of ${name}?`}
            confirmLabel={t`Delete secret`}
            onConfirm={() => void performSecret({ kind: "delete" })}
          >
            <Trans>
              The webhook can no longer check signatures until you enter the
              secret again.
            </Trans>
          </ConfirmDialog>
          <ConfirmDialog
            open={confirmingDelete}
            onOpenChange={setConfirmingDelete}
            finalFocus={menu.triggerRef}
            title={t`Delete the webhook ${name}?`}
            confirmLabel={t`Delete webhook`}
            onConfirm={() => void deleteWebhook()}
          >
            <Trans>
              The address stops working at once, and the stored requests are
              removed. The service that calls it gets an error.
            </Trans>
          </ConfirmDialog>
        </>
      }
    >
      <p className="text-sm break-words">{webhook.purpose}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <p className="min-w-0 flex-1 rounded-lg bg-muted/70 px-3 py-2 font-mono text-xs break-all">
          {webhook.url}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-describedby={headingId}
          className="self-start sm:self-auto"
          onClick={() => void copyUrl()}
        >
          <Trans>Copy address</Trans>
        </Button>
      </div>
      <StatusMessage
        tone={feedback === "copied" || feedback === null ? "muted" : "error"}
      >
        {feedback === "copied" ? (
          <Trans>Address copied.</Trans>
        ) : feedback === "copy-failed" ? (
          <Trans>Could not copy the address. Select it and copy it.</Trans>
        ) : feedback === "delete-failed" ? (
          <Trans>Could not delete the webhook. Try again.</Trans>
        ) : null}
      </StatusMessage>

      {showSecretForm ? (
        <form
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
                problem === null
                  ? `${headingId} ${helpId}`
                  : `${headingId} ${errorId} ${helpId}`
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
          <Actions>
            <Button
              type="submit"
              size="sm"
              aria-describedby={headingId}
              isPending={secretMutation.isPending}
            >
              <Trans>Save secret</Trans>
            </Button>
            {webhook.secretSet ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-describedby={headingId}
                disabled={secretMutation.isPending}
                focusableWhenDisabled
                onClick={() => {
                  flushSync(() => {
                    setValue("");
                    setProblem(null);
                    setEditing(false);
                    setSecretStatus(null);
                  });
                  menu.triggerRef.current?.focus();
                }}
              >
                <Trans>Cancel</Trans>
              </Button>
            ) : null}
          </Actions>
        </form>
      ) : (
        <p className="text-sm">
          <SecretStatus webhook={webhook} formatDate={formatDate} />
        </p>
      )}
      <StatusMessage tone={secretStatus === "error" ? "error" : "muted"}>
        {secretStatus === "saved" ? (
          <Trans>Secret saved.</Trans>
        ) : secretStatus === "deleted" ? (
          <Trans>Secret deleted.</Trans>
        ) : secretStatus === "error" ? (
          <Trans>Could not update the secret. Try again.</Trans>
        ) : null}
      </StatusMessage>

      <p className="text-xs text-muted-foreground">
        <Trans>Created {created}</Trans>
        {" · "}
        <Plural
          value={webhook.requestCount}
          one={`${requestCount} request`}
          other={`${requestCount} requests`}
        />
      </p>
    </CollapsibleItem>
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
