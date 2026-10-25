import { useLingui } from "@lingui/react";
import { Trans, useLingui as useLinguiMacro } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  CollapsibleItem,
  Detail,
  DetailList,
  ItemMenu,
  useItemMenu,
} from "@/components/layout/item";
import {
  Actions,
  InsetPanel,
  ItemGroup,
  ItemList,
  PageSection,
} from "@/components/layout/section";
import {
  EmptyState,
  LoadState,
  StatusMessage,
} from "@/components/layout/status";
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

import { ConfirmDialog } from "./ConfirmDialog";
import { WarningNote, WildcardHostWarning } from "./SettingsWarning";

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
    <PageSection
      title={<Trans>Agent secrets</Trans>}
      description={
        <Trans>
          The assistant declares the secrets it needs. Enter their values here.
          A saved value is never shown again.
        </Trans>
      }
    >
      {secrets.data === undefined ? (
        <LoadState
          failed={secrets.isError && !secrets.isFetching}
          onRetry={() => void secrets.refetch()}
          loading={<Trans>Loading secrets…</Trans>}
          error={<Trans>Could not load the secrets. Try again.</Trans>}
        />
      ) : secrets.data.length === 0 ? (
        <EmptyState>
          <Trans>
            There are no secrets yet. When you ask the assistant to set up an
            integration that needs a key or a password, it declares a secret,
            and you enter its value here.
          </Trans>
        </EmptyState>
      ) : (
        <SecretGroups secrets={secrets.data} />
      )}
    </PageSection>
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
  const groups = groupSecrets(secrets);
  const ungrouped = groups.find((group) => group.name === "");

  return (
    <div className="flex flex-col gap-6">
      {groups
        .filter((group) => group.name !== "")
        .map((group) => (
          <ItemGroup key={group.name} title={group.name}>
            {group.secrets.map((secret) => (
              <li key={secret.id}>
                <SecretItem secret={secret} level={4} />
              </li>
            ))}
          </ItemGroup>
        ))}
      {ungrouped === undefined ? null : (
        <ItemList>
          {ungrouped.secrets.map((secret) => (
            <li key={secret.id}>
              <SecretItem secret={secret} level={3} />
            </li>
          ))}
        </ItemList>
      )}
    </div>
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
  const queryClient = useQueryClient();
  const { i18n } = useLingui();
  const { t } = useLinguiMacro();
  const [value, setValue] = useState("");
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<ValueProblem | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [confirmingReplace, setConfirmingReplace] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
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
  const menu = useItemMenu();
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
    if (action === "set") menu.triggerRef.current?.focus();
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
    <CollapsibleItem
      titleId={headingId}
      title={name}
      level={level}
      mono={secret.description === ""}
      badge={
        secret.description === "" ? undefined : (
          <Badge variant="code" render={<code />}>
            {secret.key}
          </Badge>
        )
      }
      status={
        secret.pending !== null ? (
          <Badge variant="warning">
            <Trans>Change requested</Trans>
          </Badge>
        ) : secret.valueSet ? null : (
          <Badge variant="warning">
            <Trans>Needs a value</Trans>
          </Badge>
        )
      }
      attention={secret.pending !== null || !secret.valueSet || editing}
      menu={
        secret.valueSet ? (
          <>
            <ItemMenu label={t`Actions for ${name}`} control={menu}>
              {editing ? null : (
                <>
                  <MenuItem
                    disabled={mutation.isPending}
                    onClick={() => {
                      menu.focusOnClose(inputRef);
                      flushSync(() => {
                        setEditing(true);
                        setFeedback(null);
                      });
                    }}
                  >
                    <Trans>Replace value</Trans>
                  </MenuItem>
                  <MenuSeparator />
                </>
              )}
              <MenuItem
                variant="destructive"
                disabled={mutation.isPending}
                onClick={() => {
                  menu.focusOnClose("none");
                  setConfirmingDelete(true);
                }}
              >
                <Trans>Delete value</Trans>
              </MenuItem>
            </ItemMenu>
            <ConfirmDialog
              open={confirmingDelete}
              onOpenChange={setConfirmingDelete}
              finalFocus={menu.triggerRef}
              title={t`Delete the value of ${name}?`}
              confirmLabel={t`Delete value`}
              onConfirm={() => void perform({ kind: "delete" })}
            >
              <Trans>
                The assistant can no longer use this secret until you enter a
                value again. Copies that programs on its machine already have
                are not removed.
              </Trans>
            </ConfirmDialog>
          </>
        ) : undefined
      }
    >
      <DetailList>
        <Detail label={<Trans>Use</Trans>}>
          <ModeLabel mode={secret.mode} />
        </Detail>
        {secret.mode === "inject" ? (
          <Detail label={<Trans>Sent only to</Trans>}>
            <HostList hosts={secret.hosts} />
          </Detail>
        ) : null}
        <Detail label={<Trans>Value</Trans>}>
          {setAt === undefined ? (
            <Trans>Not set</Trans>
          ) : (
            <Trans>Set on {setAt}</Trans>
          )}
        </Detail>
      </DetailList>

      {secret.mode === "inject" &&
      secret.hosts.some((host) => host.startsWith("*.")) ? (
        <WildcardHostWarning />
      ) : null}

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
          <Field>
            <FieldLabel htmlFor={valueId}>
              {secret.valueSet ? (
                <Trans>New value</Trans>
              ) : (
                <Trans>Value</Trans>
              )}
            </FieldLabel>
            <FieldHelp id={valueHelpId}>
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
            </FieldHelp>
            <Input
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
            />
            {problem === null ? null : (
              <FieldError id={valueErrorId}>
                <ValueProblemText problem={problem} />
              </FieldError>
            )}
          </Field>
          {secret.mode === "reveal" ? <RevealWarning /> : null}
          <Actions>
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
                  menu.triggerRef.current?.focus();
                }}
              >
                <Trans>Cancel</Trans>
              </Button>
            ) : null}
          </Actions>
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
      ) : null}

      <StatusMessage ref={feedbackRef} tone={isError ? "error" : "muted"}>
        <FeedbackText feedback={feedback} />
      </StatusMessage>
    </CollapsibleItem>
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
    <WarningNote
      summary={
        <Trans>Commands on the assistant’s machine can read this value.</Trans>
      }
    >
      <Trans>
        Commands on the assistant’s machine can read this value and send it
        anywhere. The app hides the exact value in tool output, but not a
        changed or encoded form. Use this only when injection cannot work.
      </Trans>
    </WarningNote>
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
  return (
    <InsetPanel
      level={level}
      title={
        <Trans>The assistant asks to change how this secret is used</Trans>
      }
    >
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
      <DetailList>
        <Detail label={<Trans>Proposed use</Trans>}>
          <ModeLabel mode={pending.mode} />
        </Detail>
        {pending.mode === "inject" ? (
          <Detail label={<Trans>Proposed hosts</Trans>}>
            <HostList hosts={pending.hosts} />
          </Detail>
        ) : null}
      </DetailList>
      {pending.mode === "inject" &&
      pending.hosts.some((host) => host.startsWith("*.")) ? (
        <WildcardHostWarning />
      ) : null}
      {pending.mode === "reveal" && secret.mode !== "reveal" ? (
        <RevealWarning />
      ) : null}
      <Actions>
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
      </Actions>
    </InsetPanel>
  );
}
