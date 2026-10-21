import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useLingui } from "@lingui/react";
import { Trans, useLingui as useLinguiMacro } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { TriangleAlertIcon } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useId,
  useRef,
  useState,
} from "react";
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
  findSecretValueProblem,
  SECRET_VALUE_MAX_BYTES,
  SECRET_VALUE_MIN_LENGTH,
  type SecretDto,
  type SecretListDto,
  type SecretMode,
  type SecretValueProblem,
  secretValueProblems,
} from "@/definitions/secret.defn";
import { client } from "@/lib/orpc";

const queryKey = ["secrets"] as const;

type Feedback =
  | "saved"
  | "deleted"
  | "approved"
  | "rejected"
  | "changed"
  | "error";

export function SecretsSection() {
  const secrets = useQuery({
    queryKey,
    queryFn: () => client.secret.list(),
    staleTime: 0,
    refetchOnMount: "always",
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>
            <Trans>Agent secrets</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          <Trans>
            The assistant declares the secrets it needs. Enter their values
            here. A saved value is never shown again.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent>
        {secrets.data === undefined ? (
          <div role="status" className="flex flex-col items-start gap-3">
            {secrets.isError && !secrets.isFetching ? (
              <>
                <p className="text-destructive">
                  <Trans>Could not load the secrets. Try again.</Trans>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void secrets.refetch()}
                >
                  <Trans>Try again</Trans>
                </Button>
              </>
            ) : (
              <p className="text-muted-foreground">
                <Trans>Loading secrets…</Trans>
              </p>
            )}
          </div>
        ) : secrets.data.length === 0 ? (
          <div className="flex flex-col items-start gap-2 text-sm">
            <p className="text-muted-foreground">
              <Trans>
                There are no secrets yet. When you ask the assistant to set up
                an integration that needs a key or a password, it declares a
                secret, and you enter its value here.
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
          <SecretGroups secrets={secrets.data} />
        )}
      </CardContent>
    </Card>
  );
}

type SecretGroup = { name: string; secrets: SecretDto[] };

function groupSecrets(secrets: readonly SecretDto[]): SecretGroup[] {
  const groups = new Map<string, SecretDto[]>();
  for (const secret of secrets) {
    const group = groups.get(secret.group);
    if (group === undefined) groups.set(secret.group, [secret]);
    else group.push(secret);
  }
  return [...groups]
    .map(([name, members]) => ({ name, secrets: members }))
    .sort((a, b) =>
      a.name === "" ? 1 : b.name === "" ? -1 : a.name.localeCompare(b.name),
    );
}

function SecretGroups({ secrets }: { secrets: readonly SecretDto[] }) {
  return (
    <ul className="flex flex-col gap-4">
      {groupSecrets(secrets).flatMap((group) =>
        group.name === ""
          ? group.secrets.map((secret) => (
              <li key={secret.id}>
                <SecretItem secret={secret} level={3} />
              </li>
            ))
          : [
              <li key={`group:${group.name}`}>
                <GroupSection group={group} />
              </li>,
            ],
      )}
    </ul>
  );
}

function GroupSection({ group }: { group: SecretGroup }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-4"
    >
      <h3 id={id} className="text-base font-semibold break-words">
        {group.name}
      </h3>
      <ul className="flex flex-col gap-3">
        {group.secrets.map((secret) => (
          <li key={secret.id}>
            <SecretItem secret={secret} level={4} />
          </li>
        ))}
      </ul>
    </section>
  );
}

type Action =
  | { kind: "set"; value: string }
  | { kind: "delete" }
  | { kind: "approve" }
  | { kind: "reject" };

function runAction(target: { id: string; revision: number }, action: Action) {
  switch (action.kind) {
    case "set":
      return client.secret.setValue({ ...target, value: action.value });
    case "delete":
      return client.secret.deleteValue(target);
    case "approve":
      return client.secret.approve(target);
    case "reject":
      return client.secret.reject(target);
  }
}

const successFeedback: Record<Action["kind"], Feedback> = {
  set: "saved",
  delete: "deleted",
  approve: "approved",
  reject: "rejected",
};

const passwordManagerIgnore = {
  "data-1p-ignore": true,
  "data-lpignore": "true",
  "data-bwignore": true,
  "data-form-type": "other",
};

export function SecretItem({
  secret: fetched,
  level = 3,
}: {
  secret: SecretDto;
  level?: 3 | 4;
}) {
  const Heading = level === 3 ? "h3" : "h4";
  const queryClient = useQueryClient();
  const { i18n } = useLingui();
  const { t } = useLinguiMacro();
  const [value, setValue] = useState("");
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<ValueProblem | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [confirmingReplace, setConfirmingReplace] = useState(false);
  const [local, setLocal] = useState<SecretDto | null>(null);
  const [editRevision, setEditRevision] = useState<number | null>(null);
  const secret =
    local !== null && local.revision > fetched.revision ? local : fetched;
  const pendingKey = JSON.stringify(secret.pending);
  const [review, setReview] = useState({ key: pendingKey, updated: false });
  if (review.key !== pendingKey) {
    setReview({
      key: pendingKey,
      updated: review.key !== "null" && secret.pending !== null,
    });
  }
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLButtonElement>(null);
  const submittingRef = useRef(false);
  const id = useId();
  const headingId = `${id}-name`;
  const valueId = `${id}-value`;
  const valueHelpId = `${id}-value-help`;
  const valueErrorId = `${id}-value-error`;
  const showForm = editing || !secret.valueSet;
  const minLength = SECRET_VALUE_MIN_LENGTH;
  const maxKib = SECRET_VALUE_MAX_BYTES / 1024;
  const name = secret.description === "" ? secret.key : secret.description;
  const mutation = useMutation({
    mutationFn: ({ action, revision }: { action: Action; revision: number }) =>
      runAction({ id: secret.id, revision }, action),
    gcTime: 0,
  });
  const setAt =
    secret.valueSetAt === null
      ? undefined
      : new Intl.DateTimeFormat(i18n.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(secret.valueSetAt);

  function focusAfter(action: Action["kind"]) {
    if (action === "set") replaceRef.current?.focus();
    else if (action === "delete") inputRef.current?.focus();
    else feedbackRef.current?.focus();
  }

  async function perform(action: Action) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setFeedback(null);
    try {
      const updated = await mutation.mutateAsync({
        action,
        revision:
          action.kind === "set"
            ? (editRevision ?? secret.revision)
            : secret.revision,
      });
      queryClient.setQueryData<SecretListDto>(queryKey, (current) =>
        current?.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
      flushSync(() => {
        setLocal(updated);
        setEditRevision(null);
        setValue("");
        setProblem(null);
        setEditing(false);
        setFeedback(successFeedback[action.kind]);
      });
      focusAfter(action.kind);
    } catch (error) {
      const code: string | undefined =
        error instanceof ORPCError ? String(error.code) : undefined;
      if (code === "SECRET_CHANGED" || code === "SECRET_NOT_FOUND") {
        setValue("");
        setEditRevision(null);
        void queryClient.invalidateQueries({ queryKey });
      }
      if (code === "INVALID_SECRET_VALUE" || code === "BAD_REQUEST") {
        flushSync(() => {
          setProblem(serverProblem(error));
        });
        inputRef.current?.focus();
        return;
      }
      flushSync(() => {
        setFeedback(
          code === "SECRET_CHANGED" ||
            code === "SECRET_NOT_FOUND" ||
            code === "NO_PENDING_CHANGE"
            ? "changed"
            : "error",
        );
      });
      feedbackRef.current?.focus();
    } finally {
      mutation.reset();
      submittingRef.current = false;
    }
  }

  function submitValue() {
    if (submittingRef.current || mutation.isPending) return;
    const found = findSecretValueProblem(value);
    if (found !== undefined) {
      flushSync(() => {
        setProblem(found);
        setFeedback(null);
      });
      inputRef.current?.focus();
      return;
    }
    if (secret.valueSet) {
      setConfirmingReplace(true);
      return;
    }
    void perform({ kind: "set", value });
  }

  const isError = feedback === "changed" || feedback === "error";

  return (
    <article
      aria-labelledby={headingId}
      className="flex flex-col gap-4 rounded-lg border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Heading
          id={headingId}
          className={
            secret.description === ""
              ? "font-mono text-base font-semibold break-all"
              : "text-base font-semibold break-words"
          }
        >
          {name}
        </Heading>
        {secret.description === "" ? null : (
          <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs break-all text-muted-foreground">
            {secret.key}
          </code>
        )}
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">
          <Trans>Use</Trans>
        </dt>
        <dd>
          <ModeLabel mode={secret.mode} />
        </dd>
        {secret.mode === "inject" ? (
          <>
            <dt className="text-muted-foreground">
              <Trans>Sent only to</Trans>
            </dt>
            <dd>
              <HostList hosts={secret.hosts} />
            </dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">
          <Trans>Value</Trans>
        </dt>
        <dd>
          {setAt === undefined ? (
            <Trans>Not set</Trans>
          ) : (
            <Trans>Set on {setAt}</Trans>
          )}
        </dd>
      </dl>

      {secret.pending === null ? null : (
        <PendingChange
          secret={secret}
          pending={secret.pending}
          updated={review.updated}
          level={level === 3 ? 4 : 5}
          isPending={mutation.isPending}
          onApprove={() => void perform({ kind: "approve" })}
          onReject={() => void perform({ kind: "reject" })}
        />
      )}

      {showForm ? (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submitValue();
          }}
        >
          <div className="flex flex-col gap-2">
            <label htmlFor={valueId} className="font-medium">
              {secret.valueSet ? (
                <Trans>New value</Trans>
              ) : (
                <Trans>Value</Trans>
              )}
            </label>
            <p id={valueHelpId} className="text-sm text-muted-foreground">
              {secret.mode === "inject" ? (
                <Trans>
                  The assistant’s machine gets only a placeholder. The app puts
                  the value into requests to the hosts above.
                </Trans>
              ) : (
                <Trans>
                  Commands on the assistant’s machine can read this value.
                </Trans>
              )}{" "}
              <Trans>
                Use {minLength} characters to {maxKib} KiB.
              </Trans>
            </p>
            <input
              ref={inputRef}
              id={valueId}
              name={`secret-${secret.key}`}
              type="password"
              value={value}
              readOnly={mutation.isPending}
              aria-describedby={
                problem === null
                  ? valueHelpId
                  : `${valueErrorId} ${valueHelpId}`
              }
              aria-invalid={problem === null ? undefined : true}
              autoComplete="off"
              spellCheck={false}
              {...passwordManagerIgnore}
              onChange={(event) => {
                if (editRevision === null) setEditRevision(secret.revision);
                setValue(event.target.value);
                setProblem(null);
                setFeedback(null);
              }}
              className="h-10 rounded-md border border-input bg-background px-3 text-base outline-none read-only:opacity-50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
            />
            {problem === null ? null : (
              <p id={valueErrorId} className="text-sm text-destructive">
                <ValueProblemText problem={problem} />
              </p>
            )}
          </div>
          {secret.mode === "reveal" ? <RevealWarning /> : null}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" isPending={mutation.isPending}>
              <Trans>Save value</Trans>
            </Button>
            {secret.valueSet ? (
              <Button
                type="button"
                variant="outline"
                disabled={mutation.isPending}
                focusableWhenDisabled
                onClick={() => {
                  flushSync(() => {
                    setValue("");
                    setEditRevision(null);
                    setProblem(null);
                    setEditing(false);
                    setFeedback(null);
                  });
                  replaceRef.current?.focus();
                }}
              >
                <Trans>Cancel</Trans>
              </Button>
            ) : null}
          </div>
          <ConfirmDialog
            open={confirmingReplace}
            onOpenChange={setConfirmingReplace}
            finalFocus={inputRef}
            title={t`Replace the value of ${name}?`}
            confirmLabel={t`Replace value`}
            onConfirm={() => void perform({ kind: "set", value })}
          >
            <Trans>
              The saved value is overwritten and cannot be shown or restored.
            </Trans>
          </ConfirmDialog>
        </form>
      ) : (
        <div className="flex flex-wrap gap-3">
          <Button
            ref={replaceRef}
            type="button"
            variant="outline"
            disabled={mutation.isPending}
            focusableWhenDisabled
            onClick={() => {
              flushSync(() => {
                setEditing(true);
                setFeedback(null);
              });
              inputRef.current?.focus();
            }}
          >
            <Trans>Replace value</Trans>
          </Button>
          <ConfirmDialog
            trigger={
              <Button
                type="button"
                variant="destructive"
                disabled={mutation.isPending}
                focusableWhenDisabled
              />
            }
            triggerLabel={t`Delete value`}
            title={t`Delete the value of ${name}?`}
            confirmLabel={t`Delete value`}
            onConfirm={() => void perform({ kind: "delete" })}
          >
            <Trans>
              The assistant can no longer use this secret until you enter a
              value again. Copies that programs on its machine already have are
              not removed.
            </Trans>
          </ConfirmDialog>
        </div>
      )}

      <p
        ref={feedbackRef}
        tabIndex={-1}
        role="status"
        className={
          isError
            ? "text-sm text-destructive outline-none"
            : "text-sm text-muted-foreground outline-none"
        }
      >
        <FeedbackText feedback={feedback} />
      </p>
    </article>
  );
}

type ValueProblem = SecretValueProblem | "server";

function serverProblem(error: unknown): ValueProblem {
  if (error instanceof ORPCError) {
    const data: unknown = error.data;
    if (
      typeof data === "object" &&
      data !== null &&
      "problem" in data &&
      typeof data.problem === "string" &&
      (secretValueProblems as readonly string[]).includes(data.problem)
    ) {
      return data.problem as SecretValueProblem;
    }
  }
  return "server";
}

function ValueProblemText({ problem }: { problem: ValueProblem }) {
  const maxKib = SECRET_VALUE_MAX_BYTES / 1024;
  const minLength = SECRET_VALUE_MIN_LENGTH;
  switch (problem) {
    case "empty":
      return <Trans>Enter the value.</Trans>;
    case "short":
      return <Trans>Enter a value of at least {minLength} characters.</Trans>;
    case "long":
      return <Trans>Enter a value of at most {maxKib} KiB.</Trans>;
    case "nul":
      return <Trans>Remove the NUL character from the value.</Trans>;
    case "placeholder":
      return (
        <Trans>
          The value contains a secret placeholder. Enter the real value.
        </Trans>
      );
    case "server":
      return (
        <Trans>The app did not accept this value. Check it and retry.</Trans>
      );
  }
}

function FeedbackText({ feedback }: { feedback: Feedback | null }) {
  switch (feedback) {
    case null:
      return null;
    case "saved":
      return <Trans>Value saved.</Trans>;
    case "deleted":
      return <Trans>Value deleted.</Trans>;
    case "approved":
      return <Trans>Change approved.</Trans>;
    case "rejected":
      return <Trans>Change rejected.</Trans>;
    case "changed":
      return (
        <Trans>
          This secret changed while you were reviewing it. Check it again and
          retry.
        </Trans>
      );
    case "error":
      return <Trans>Could not update the secret. Try again.</Trans>;
  }
}

function ModeLabel({ mode }: { mode: SecretMode }) {
  return mode === "inject" ? (
    <Trans>Inject into requests</Trans>
  ) : (
    <Trans>Reveal to the machine</Trans>
  );
}

function HostList({ hosts }: { hosts: readonly string[] }) {
  return (
    <ul className="flex flex-col">
      {hosts.map((host) => (
        <li key={host} className="font-mono break-all">
          {host}
        </li>
      ))}
    </ul>
  );
}

function RevealWarning() {
  return (
    <div
      role="note"
      className="flex gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-950 dark:text-amber-100"
    >
      <TriangleAlertIcon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <p className="text-pretty">
        <Trans>
          Commands on the assistant’s machine can read this value and send it
          anywhere. The app hides the exact value in tool output, but not a
          changed or encoded form. Use this only when injection cannot work.
        </Trans>
      </p>
    </div>
  );
}

function PendingChange({
  secret,
  pending,
  updated,
  level,
  isPending,
  onApprove,
  onReject,
}: {
  secret: SecretDto;
  pending: NonNullable<SecretDto["pending"]>;
  updated: boolean;
  level: 4 | 5;
  isPending: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const Heading = level === 4 ? "h4" : "h5";
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-lg border border-primary/40 p-4"
    >
      <Heading id={id} className="font-medium">
        <Trans>The assistant asks to change how this secret is used</Trans>
      </Heading>
      <p className="text-sm text-muted-foreground">
        <Trans>
          The current use stays in effect until you approve the change.
        </Trans>
      </p>
      {updated ? (
        <p role="status" className="text-sm font-medium">
          <Trans>The assistant changed this request. Review it again.</Trans>
        </p>
      ) : null}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">
          <Trans>Proposed use</Trans>
        </dt>
        <dd>
          <ModeLabel mode={pending.mode} />
        </dd>
        {pending.mode === "inject" ? (
          <>
            <dt className="text-muted-foreground">
              <Trans>Proposed hosts</Trans>
            </dt>
            <dd>
              <HostList hosts={pending.hosts} />
            </dd>
          </>
        ) : null}
      </dl>
      {pending.mode === "reveal" && secret.mode !== "reveal" ? (
        <RevealWarning />
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="button" isPending={isPending} onClick={onApprove}>
          <Trans>Approve change</Trans>
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={isPending}
          focusableWhenDisabled
          onClick={onReject}
        >
          <Trans>Reject change</Trans>
        </Button>
      </div>
    </section>
  );
}

function ConfirmDialog({
  trigger,
  triggerLabel,
  open,
  onOpenChange,
  finalFocus,
  title,
  confirmLabel,
  onConfirm,
  children,
}: {
  trigger?: ReactElement;
  triggerLabel?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  finalFocus?: RefObject<HTMLElement | null>;
  title: string;
  confirmLabel: string;
  onConfirm: () => void;
  children: ReactNode;
}) {
  return (
    <AlertDialog.Root
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined
        ? {}
        : {
            onOpenChange: (next: boolean) => {
              onOpenChange(next);
            },
          })}
    >
      {trigger === undefined ? null : (
        <AlertDialog.Trigger render={trigger}>
          {triggerLabel}
        </AlertDialog.Trigger>
      )}
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 min-h-dvh bg-black/40" />
        <AlertDialog.Popup
          {...(finalFocus === undefined ? {} : { finalFocus })}
          className="fixed top-1/2 left-1/2 flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border bg-background p-6 text-foreground shadow-lg outline-none"
        >
          <AlertDialog.Title className="text-lg font-semibold">
            {title}
          </AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground">
            {children}
          </AlertDialog.Description>
          <div className="flex flex-wrap justify-end gap-3">
            <AlertDialog.Close render={<Button variant="outline" />}>
              <Trans>Cancel</Trans>
            </AlertDialog.Close>
            <AlertDialog.Close
              render={<Button variant="destructive" />}
              onClick={onConfirm}
            >
              {confirmLabel}
            </AlertDialog.Close>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
