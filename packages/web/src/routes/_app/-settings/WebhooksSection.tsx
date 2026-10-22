import { useLingui } from "@lingui/react";
import { Trans, useLingui as useLinguiMacro } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
    <Card>
      <CardHeader>
        <CardTitle>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Trans>Webhooks</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          <Trans>
            Web addresses that outside services call to wake the assistant.
            Anyone who knows an address can call it, so share it only with the
            service it is for.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <RemovalStatus
          removal={removal.removal}
          statusRef={removal.ref}
          deleted={<Trans>Webhook deleted.</Trans>}
          missing={<Trans>The webhook was already deleted.</Trans>}
        />
        {webhooks.data === undefined ? (
          <div role="status" className="flex flex-col items-start gap-3">
            {webhooks.isError ? (
              <>
                <p className="text-destructive">
                  <Trans>Could not load the webhooks. Try again.</Trans>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  isPending={webhooks.isFetching}
                  onClick={() => void retry()}
                >
                  <Trans>Try again</Trans>
                </Button>
              </>
            ) : (
              <p className="text-muted-foreground">
                <Trans>Loading webhooks…</Trans>
              </p>
            )}
          </div>
        ) : webhooks.data.length === 0 ? (
          <div className="flex flex-col items-start gap-2 text-sm">
            <p className="text-muted-foreground">
              <Trans>
                There are no webhooks yet. When you ask the assistant to react
                to events from another service, it creates a webhook, and it is
                listed here.
              </Trans>
            </p>
            <Link
              to="/"
              className="inline-flex min-h-6 items-center font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              <Trans>Talk to the assistant</Trans>
            </Link>
          </div>
        ) : (
          <ul className="flex flex-col gap-4">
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
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

type Feedback = "copied" | "copy-failed" | "delete-failed";

function WebhookItem({
  webhook,
  onRemoved,
}: {
  webhook: WebhookDto;
  onRemoved: (kind: Removal) => void;
}) {
  const { i18n } = useLingui();
  const { t } = useLinguiMacro();
  const queryClient = useQueryClient();
  const formatNumber = useFormatNumber();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const submittingRef = useRef(false);
  const id = useId();
  const headingId = `${id}-name`;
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

  return (
    <article
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      <h3
        id={headingId}
        className="font-mono text-base font-semibold break-all"
      >
        {webhook.name}
      </h3>
      <p className="text-sm break-words">{webhook.purpose}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">
          <Trans>Address</Trans>
        </dt>
        <dd className="font-mono text-xs break-all">{webhook.url}</dd>
        <dt className="text-muted-foreground">
          <Trans>Created</Trans>
        </dt>
        <dd>{formatDate(webhook.createdAt)}</dd>
        <dt className="text-muted-foreground">
          <Trans>Last request</Trans>
        </dt>
        <dd>
          {webhook.lastRequestAt === null ? (
            <Trans>Never</Trans>
          ) : (
            formatDate(webhook.lastRequestAt)
          )}
        </dd>
        <dt className="text-muted-foreground">
          <Trans>Requests</Trans>
        </dt>
        <dd>{formatNumber(webhook.requestCount)}</dd>
        <dt className="text-muted-foreground">
          <Trans>Signing secret</Trans>
        </dt>
        <dd>
          <SecretStatus webhook={webhook} formatDate={formatDate} />
        </dd>
      </dl>
      {webhook.secretSource === "user" ? (
        <UserSecret webhook={webhook} headingId={headingId} />
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          variant="outline"
          aria-describedby={headingId}
          onClick={() => void copyUrl()}
        >
          <Trans>Copy address</Trans>
        </Button>
        <ConfirmDialog
          trigger={
            <Button
              type="button"
              variant="outline"
              aria-describedby={headingId}
              isPending={remove.isPending}
            />
          }
          triggerLabel={t`Delete webhook`}
          title={t`Delete the webhook ${name}?`}
          confirmLabel={t`Delete webhook`}
          onConfirm={() => void deleteWebhook()}
        >
          <Trans>
            The address stops working at once, and the stored requests are
            removed. The service that calls it gets an error.
          </Trans>
        </ConfirmDialog>
      </div>
      <p
        role="status"
        className={
          feedback === "copied" || feedback === null
            ? "text-sm text-muted-foreground empty:hidden"
            : "text-sm text-destructive empty:hidden"
        }
      >
        {feedback === "copied" ? (
          <Trans>Address copied.</Trans>
        ) : feedback === "copy-failed" ? (
          <Trans>Could not copy the address. Select it and copy it.</Trans>
        ) : feedback === "delete-failed" ? (
          <Trans>Could not delete the webhook. Try again.</Trans>
        ) : null}
      </p>
    </article>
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
      return <Trans>None</Trans>;
    case "agent":
      return <Trans>Managed by the assistant</Trans>;
    case "user": {
      if (!webhook.secretSet || webhook.secretSetAt === null) {
        return (
          <span className="font-medium">
            <Trans>Needed: enter it below</Trans>
          </span>
        );
      }
      const setAt = formatDate(webhook.secretSetAt);
      return <Trans>Set on {setAt}</Trans>;
    }
  }
}

type SecretProblem = WebhookSecretProblem | "server";

const passwordManagerIgnore = {
  "data-1p-ignore": true,
  "data-lpignore": "true",
  "data-bwignore": true,
  "data-form-type": "other",
};

function UserSecret({
  webhook: fetched,
  headingId,
}: {
  webhook: WebhookDto;
  headingId: string;
}) {
  const { t } = useLinguiMacro();
  const queryClient = useQueryClient();
  const fetchedKey = `${String(fetched.secretSet)}:${fetched.secretSetAt?.getTime().toString() ?? "none"}`;
  const [local, setLocal] = useState<{
    fetchedKey: string;
    webhook: WebhookDto | null;
  }>({ fetchedKey, webhook: null });
  if (local.fetchedKey !== fetchedKey) {
    setLocal({ fetchedKey, webhook: null });
  }
  const webhook = local.webhook ?? fetched;
  const [value, setValue] = useState("");
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<SecretProblem | null>(null);
  const [status, setStatus] = useState<"saved" | "deleted" | "error" | null>(
    null,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLButtonElement>(null);
  const submittingRef = useRef(false);
  const id = useId();
  const valueId = `${id}-secret`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const showForm = editing || !webhook.secretSet;
  const name = webhook.name;
  const mutation = useMutation({
    mutationFn: (
      action: { kind: "set"; value: string } | { kind: "delete" },
    ) =>
      action.kind === "set"
        ? client.webhook.setSecret({ id: webhook.id, value: action.value })
        : client.webhook.deleteSecret({ id: webhook.id }),
    gcTime: 0,
  });

  async function perform(
    action: { kind: "set"; value: string } | { kind: "delete" },
  ) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setStatus(null);
    try {
      const updated = await mutation.mutateAsync(action);
      queryClient.setQueryData<WebhookListDto>(queryKey, (current) =>
        current?.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
      flushSync(() => {
        setLocal({ fetchedKey, webhook: updated });
        setValue("");
        setProblem(null);
        setEditing(false);
        setStatus(action.kind === "set" ? "saved" : "deleted");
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
      setStatus("error");
    } finally {
      mutation.reset();
      submittingRef.current = false;
    }
  }

  function submit() {
    if (submittingRef.current || mutation.isPending) return;
    const found = findWebhookSecretProblem(value);
    if (found !== undefined) {
      flushSync(() => {
        setProblem(found);
        setStatus(null);
      });
      inputRef.current?.focus();
      return;
    }
    void perform({ kind: "set", value });
  }

  return (
    <div className="flex flex-col gap-3">
      {showForm ? (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="flex flex-col gap-2">
            <label htmlFor={valueId} className="font-medium">
              {webhook.secretSet ? (
                <Trans>New signing secret</Trans>
              ) : (
                <Trans>Signing secret</Trans>
              )}
            </label>
            <p id={helpId} className="text-sm text-muted-foreground">
              <Trans>
                Copy it from the settings of the service that calls this
                webhook. The webhook uses it to check that requests come from
                that service. It is never shown again.
              </Trans>
            </p>
            <input
              ref={inputRef}
              id={valueId}
              name={`webhook-secret-${webhook.name}`}
              type="password"
              value={value}
              readOnly={mutation.isPending}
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
                setStatus(null);
              }}
              className="h-10 rounded-md border border-input bg-background px-3 text-base outline-none read-only:opacity-50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
            />
            <p
              id={errorId}
              aria-live="polite"
              className="text-sm text-destructive empty:hidden"
            >
              {problem === null ? null : (
                <SecretProblemText problem={problem} />
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button
              type="submit"
              aria-describedby={headingId}
              isPending={mutation.isPending}
            >
              <Trans>Save secret</Trans>
            </Button>
            {webhook.secretSet ? (
              <Button
                type="button"
                variant="outline"
                aria-describedby={headingId}
                disabled={mutation.isPending}
                focusableWhenDisabled
                onClick={() => {
                  flushSync(() => {
                    setValue("");
                    setProblem(null);
                    setEditing(false);
                    setStatus(null);
                  });
                  replaceRef.current?.focus();
                }}
              >
                <Trans>Cancel</Trans>
              </Button>
            ) : null}
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-3">
          <Button
            ref={replaceRef}
            type="button"
            variant="outline"
            aria-describedby={headingId}
            disabled={mutation.isPending}
            focusableWhenDisabled
            onClick={() => {
              flushSync(() => {
                setEditing(true);
                setStatus(null);
              });
              inputRef.current?.focus();
            }}
          >
            <Trans>Replace secret</Trans>
          </Button>
          <ConfirmDialog
            trigger={
              <Button
                type="button"
                variant="outline"
                aria-describedby={headingId}
                disabled={mutation.isPending}
                focusableWhenDisabled
              />
            }
            triggerLabel={t`Delete secret`}
            title={t`Delete the signing secret of ${name}?`}
            confirmLabel={t`Delete secret`}
            onConfirm={() => void perform({ kind: "delete" })}
          >
            <Trans>
              The webhook can no longer check signatures until you enter the
              secret again.
            </Trans>
          </ConfirmDialog>
        </div>
      )}
      <p
        role="status"
        className={
          status === "error"
            ? "text-sm text-destructive empty:hidden"
            : "text-sm text-muted-foreground empty:hidden"
        }
      >
        {status === "saved" ? (
          <Trans>Secret saved.</Trans>
        ) : status === "deleted" ? (
          <Trans>Secret deleted.</Trans>
        ) : status === "error" ? (
          <Trans>Could not update the secret. Try again.</Trans>
        ) : null}
      </p>
    </div>
  );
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
