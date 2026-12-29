import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, type RefObject, useRef, useState } from "react";
import { flushSync } from "react-dom";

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
  findSecretValueProblem,
  SECRET_VALUE_MAX_BYTES,
  SECRET_VALUE_MIN_LENGTH,
  type SecretDto,
  type SecretValueProblem,
  secretValueProblems,
} from "@/definitions/secret.defn";
import { client } from "@/lib/orpc";

import type { Review } from "./ApprovalList";
import { ConfirmDialog } from "./ConfirmDialog";
import { SecretFacts, secretName, SecretWarning } from "./SecretReview";
import { Attention, SettingsDialog } from "./SettingsDialog";
import {
  SettingsList,
  SettingsRow,
  SettingsSection,
  RowText,
} from "./SettingsList";
import { needsValue, secretsQuery } from "./settingsQueries";

type Selection = { secret: SecretDto; clear: boolean };
export function SecretsSection({
  onReview,
}: {
  onReview: (request: Review) => void;
}) {
  const { t } = useLingui();
  const secrets = useQuery(secretsQuery);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [result, setResult] = useState("");
  const outcome = useRef<HTMLParagraphElement>(null);
  function open(secret: SecretDto, clear = false) {
    setResult("");
    setSelection({ secret, clear });
  }
  const rows = secrets.data?.toSorted(
    (a, b) =>
      Number(needsValue(b)) - Number(needsValue(a)) ||
      Number(!!b.pending) - Number(!!a.pending),
  );
  function review(item: SecretDto) {
    if (item.pending) {
      setSelection(null);
      onReview({ kind: "secret", item, pending: item.pending });
    }
  }
  return (
    <SettingsSection title={t`Secrets`}>
      <StatusMessage ref={outcome}>{result}</StatusMessage>
      {secrets.isError || !rows ? (
        <LoadState
          failed={secrets.isError}
          retrying={secrets.isFetching}
          onRetry={() => void secrets.refetch()}
          loading={<Trans>Loading secrets…</Trans>}
          error={<Trans>Could not load the secrets. Try again.</Trans>}
        />
      ) : null}
      {rows &&
        (rows.length === 0 ? (
          <EmptyState>
            <Trans>
              There are no secrets yet. Ask the assistant to set up access to a
              service.
            </Trans>
          </EmptyState>
        ) : (
          <SettingsList
            items={rows}
            find={t`Find a secret`}
            text={(s) => [s.key, s.group, s.description, ...s.hosts].join(" ")}
            filter={{ label: t`Missing`, matches: needsValue }}
          >
            {(secret) => {
              const name = secretName(secret);
              const count = secret.hosts.length;
              const host = secret.hosts[0];
              const missing = needsValue(secret);
              return (
                <SettingsRow
                  key={secret.id}
                  name={name}
                  onOpen={() => {
                    open(secret);
                  }}
                  action={
                    secret.valueSet ? null : missing ? (
                      <Button
                        variant="outline"
                        aria-label={t`Enter value for ${name}`}
                        className="pointer-coarse:h-11"
                        onClick={() => {
                          open(secret);
                        }}
                      >
                        <Trans>Enter value</Trans>
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        aria-label={t`Review the value for ${name}`}
                        className="pointer-coarse:h-11"
                        onClick={() => {
                          review(secret);
                        }}
                      >
                        <Trans>Review</Trans>
                      </Button>
                    )
                  }
                  menuItems={
                    secret.valueSet
                      ? [
                          {
                            label: t`Replace value`,
                            onClick: () => {
                              open(secret);
                            },
                          },
                          {
                            label: t`Clear value`,
                            destructive: true,
                            onClick: () => {
                              open(secret, true);
                            },
                          },
                        ]
                      : []
                  }
                >
                  {secret.description && <RowText mono>{secret.key}</RowText>}
                  <RowText>
                    {secret.mode === "reveal"
                      ? t`Commands can read it`
                      : count === 1
                        ? t`Sent only to ${host}`
                        : t`Sent only to ${count} hosts`}
                  </RowText>
                  {missing ? (
                    <Attention>
                      <Trans>Needs a value</Trans>
                    </Attention>
                  ) : secret.pending?.source ? (
                    <Attention>
                      <Trans>A value waits for your review</Trans>
                    </Attention>
                  ) : secret.pending ? (
                    <span className="text-sm">
                      <Trans>A change waits for your review</Trans>
                    </span>
                  ) : null}
                </SettingsRow>
              );
            }}
          </SettingsList>
        ))}
      {selection && (
        <SecretDialog
          statusRef={outcome}
          selection={selection}
          current={rows?.find((s) => s.id === selection.secret.id)}
          onClose={() => {
            setSelection(null);
          }}
          onReview={() => {
            review(selection.secret);
          }}
          onDone={(clear) => {
            flushSync(() => {
              setResult(clear ? t`Value cleared.` : t`Value saved.`);
              setSelection(null);
            });
            outcome.current?.focus();
          }}
        />
      )}
    </SettingsSection>
  );
}

function SecretDialog({
  selection,
  current,
  onClose,
  statusRef,
  onDone,
  onReview,
}: {
  selection: Selection;
  current: SecretDto | undefined;
  onClose: () => void;
  statusRef: RefObject<HTMLElement | null>;
  onDone: (clear: boolean) => void;
  onReview: () => void;
}) {
  const complete = useRef(false);
  const { t } = useLingui();
  const { secret } = selection;
  const { id, revision, pending, valueSet } = secret;
  const name = secretName(secret);
  const cache = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const formId = useId();
  const errorId = useId();
  const helpId = useId();
  const [problem, setProblem] = useState<ValueProblem | null>(null);
  const [confirm, setConfirm] = useState<"clear" | "replace" | null>(
    selection.clear ? "clear" : null,
  );
  const [stale, setStale] = useState(false);
  const busy = useRef(false);
  const mutation = useMutation({
    gcTime: 0,
    mutationFn: (clear: boolean) =>
      clear
        ? client.secret.deleteValue({ id, revision })
        : client.secret.setValue({
            id,
            revision,
            value: input.current?.value ?? "",
          }),
  });
  const changed = stale || current?.revision !== revision;
  function report(issue: ValueProblem) {
    flushSync(() => {
      setProblem(issue);
    });
    input.current?.focus();
  }
  async function save(clear: boolean) {
    if (busy.current || changed) return;
    busy.current = true;
    try {
      const next = await mutation.mutateAsync(clear);
      await cache.cancelQueries({ queryKey: secretsQuery.queryKey });
      cache.setQueryData(secretsQuery.queryKey, (rows) =>
        rows?.map((item) =>
          item.id === id && item.revision === revision ? next : item,
        ),
      );
      complete.current = true;
      onDone(clear);
      void cache.invalidateQueries({ queryKey: secretsQuery.queryKey });
    } catch (error) {
      if (error instanceof ORPCError) {
        if (
          error.code === "SECRET_CHANGED" ||
          error.code === "SECRET_NOT_FOUND"
        ) {
          setStale(true);
          void cache.invalidateQueries({ queryKey: secretsQuery.queryKey });
        }
        if (
          error.code === "INVALID_SECRET_VALUE" ||
          error.code === "BAD_REQUEST"
        )
          report(serverProblem(error));
      }
    } finally {
      busy.current = false;
    }
  }
  const sending = mutation.isPending;
  const clearing = confirm === "clear";
  const min = SECRET_VALUE_MIN_LENGTH;
  return (
    <SettingsDialog
      finalFocus={() => (complete.current ? statusRef.current : null)}
      title={name}
      busy={sending}
      onClose={onClose}
      footer={
        changed ? (
          <Button variant="outline" onClick={onClose}>
            <Trans>Close</Trans>
          </Button>
        ) : (
          <>
            {mutation.isError && !problem && (
              <p role="alert" className="w-full text-destructive">
                <Trans>Could not update the secret. Try again.</Trans>
              </p>
            )}
            {valueSet && (
              <Button
                variant="ghost"
                className="-ms-2.5 me-auto text-destructive"
                disabled={sending}
                onClick={() => {
                  setConfirm("clear");
                }}
              >
                <Trans>Clear value</Trans>
              </Button>
            )}
            <Button variant="outline" disabled={sending} onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type="submit" form={formId} isPending={sending}>
              {valueSet ? t`Replace value` : t`Approve and save`}
            </Button>
          </>
        )
      }
    >
      {changed ? (
        <p role="alert">
          <Trans>
            This secret changed. Close this dialog and check its details again.
          </Trans>
        </p>
      ) : (
        <>
          {secret.mode === "reveal" && <SecretWarning />}
          <SecretFacts secret={secret} />
          {pending && (
            <div className="flex items-center justify-between gap-2">
              <p>
                {pending.source
                  ? t`A proposed value waits for your review. Saving your own value discards it.`
                  : pending.delete
                    ? t`If you approve the pending request, this secret and its value will be deleted.`
                    : t`A change waits for your review. If you approve it, it will apply to the value you save.`}
              </p>
              <Button variant="outline" disabled={sending} onClick={onReview}>
                <Trans>Review</Trans>
              </Button>
            </div>
          )}
          {!valueSet && (
            <p>
              <Trans>Saving also approves the key, use and hosts above.</Trans>
            </p>
          )}
          <form
            id={formId}
            onSubmit={(event) => {
              event.preventDefault();
              const issue = findSecretValueProblem(input.current?.value ?? "");
              if (issue) report(issue);
              else if (valueSet) setConfirm("replace");
              else void save(false);
            }}
          >
            <Field>
              <FieldLabel htmlFor={`${formId}-value`}>
                {valueSet ? t`New value` : t`Value`}
              </FieldLabel>
              <Input
                ref={input}
                id={`${formId}-value`}
                type="password"
                placeholder={valueSet ? "••••••••" : undefined}
                readOnly={sending}
                data-1p-ignore
                data-lpignore="true"
                data-bwignore
                data-form-type="other"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={!!problem}
                aria-describedby={problem ? `${helpId} ${errorId}` : helpId}
                onChange={() => {
                  setProblem(null);
                  mutation.reset();
                }}
              />
              <FieldHelp id={helpId}>
                <Trans>
                  At least {min} characters. You cannot see it again after you
                  save it.
                </Trans>
              </FieldHelp>
              {problem && (
                <FieldError id={errorId}>
                  <ValueProblemText problem={problem} />
                </FieldError>
              )}
            </Field>
          </form>
          <ConfirmDialog
            open={!!confirm}
            onOpenChange={(open) => {
              if (!open) setConfirm(null);
            }}
            finalFocus={input}
            title={
              clearing
                ? t`Clear the value of ${name}?`
                : t`Replace the value of ${name}?`
            }
            confirmLabel={clearing ? t`Clear value` : t`Replace value`}
            onConfirm={() => void save(clearing)}
          >
            <code className="block">{secret.key}</code>
            {clearing
              ? t`The saved value is removed and cannot be restored. The key and use stay. The assistant cannot use this secret until you enter a value again.`
              : t`The old value is overwritten and cannot be restored.`}
            {pending && (
              <span className="block">
                {clearing
                  ? t`Clearing the value also cancels the pending request.`
                  : pending.source
                    ? t`Your value replaces the proposed value, which is discarded.`
                    : pending.delete
                      ? t`The pending request to delete this secret stays.`
                      : t`The pending change will apply to the new value if you approve it.`}
              </span>
            )}
          </ConfirmDialog>
        </>
      )}
    </SettingsDialog>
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
