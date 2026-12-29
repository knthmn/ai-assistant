import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  WATCH_CHECK_MINUTES,
  PushSetup,
  type WatchSourceDto,
} from "@/definitions/watch.defn";
import { client } from "@/lib/orpc";

import { CopyValue } from "./ConnectionFields";
import { OutsideLink } from "./connectionProviders";
import { Attention, Part, SettingsDialog } from "./SettingsDialog";
import { watchesQuery } from "./settingsQueries";

const PUBLISHER = "gmail-api-push@system.gserviceaccount.com";

export function OutlookDelay() {
  return (
    <Attention>
      <Plural
        value={WATCH_CHECK_MINUTES}
        one="Faster delivery is unavailable. Mail is checked every minute."
        other="Faster delivery is unavailable. Mail is checked every # minutes."
      />
    </Attention>
  );
}

export function PushPart({
  source,
  readOff,
  onOpen,
}: {
  source: WatchSourceDto;
  readOff: boolean;
  onOpen: () => void;
}) {
  const { t } = useLingui();
  const { push } = source;
  return (
    <Part title={t`New mail for watches`}>
      <div className="flex items-center justify-between gap-3 text-sm">
        {readOff ? (
          <span>{t`Not checked while Read is off.`}</span>
        ) : push?.problem ? (
          <Attention>
            <Plural
              value={WATCH_CHECK_MINUTES}
              one="Faster delivery stopped. Mail is checked every minute."
              other="Faster delivery stopped. Mail is checked every # minutes."
            />
          </Attention>
        ) : (
          <span>
            {push ? (
              t`Faster delivery is on.`
            ) : (
              <Plural
                value={WATCH_CHECK_MINUTES}
                one="Checked every minute."
                other="Checked every # minutes."
              />
            )}
          </span>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={readOff}
          onClick={onOpen}
        >
          {push ? t`Edit setup` : t`Set up faster delivery`}
        </Button>
      </div>
    </Part>
  );
}

type Problem = "topic" | "account" | "format" | "email" | "failed";

export function PushDialog({
  source,
  onClose,
}: {
  source: WatchSourceDto;
  onClose: (message?: string) => void;
}) {
  const { t } = useLingui();
  const cache = useQueryClient();
  const id = useId();
  const { push, connectionId } = source;
  const [topic, setTopic] = useState(push?.topic ?? "");
  const [account, setAccount] = useState(push?.serviceAccount ?? "");
  const [problem, setProblem] = useState<Problem | null>(push?.problem ?? null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const topicInput = useRef<HTMLInputElement>(null);
  const accountInput = useRef<HTMLInputElement>(null);

  function fail(next: Problem) {
    setProblem(next);
    if (next === "topic" || next === "format") topicInput.current?.focus();
    if (next === "account" || next === "email") accountInput.current?.focus();
  }
  async function run(work: () => Promise<void>, message: string) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setProblem(null);
    try {
      await work();
      onClose(message);
    } catch (error) {
      fail(
        error instanceof ORPCError && error.code === "PUSH_TOPIC_REJECTED"
          ? "topic"
          : "failed",
      );
    } finally {
      saving.current = false;
      setBusy(false);
      void cache.invalidateQueries({ queryKey: watchesQuery.queryKey });
    }
  }
  function save() {
    const setup = PushSetup.safeParse({ topic, serviceAccount: account });
    if (!setup.success) {
      fail(setup.error.issues[0]?.path[0] === "topic" ? "format" : "email");
      return;
    }
    void run(
      () => client.watch.setPush({ connectionId, ...setup.data }),
      t`Faster delivery is on.`,
    );
  }
  const topicProblem =
    problem === "topic"
      ? t`Google cannot publish to this topic. Check its name and the role in step 2.`
      : problem === "format"
        ? t`Enter the full name, such as projects/my-project/topics/gmail.`
        : null;
  const accountProblem =
    problem === "account"
      ? t`Google used another service account. Enter the one from step 4.`
      : problem === "email"
        ? t`Enter the email address of the service account.`
        : null;
  return (
    <SettingsDialog
      title={t`Set up faster delivery`}
      busy={busy}
      onClose={() => {
        onClose();
      }}
      footer={
        <>
          {push && (
            <Button
              variant="ghost"
              className="-ms-2.5 me-auto text-destructive"
              disabled={busy}
              onClick={() =>
                void run(
                  () => client.watch.removePush({ connectionId }),
                  t`Faster delivery is off.`,
                )
              }
            >{t`Turn off`}</Button>
          )}
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              onClose();
            }}
          >{t`Cancel`}</Button>
          <Button type="submit" form={id} disabled={busy}>
            {busy ? t`Saving…` : t`Save`}
          </Button>
        </>
      }
    >
      <Part title={t`Google Cloud Pub/Sub`}>
        <ol className="flex list-decimal flex-col gap-3 ps-5 text-sm/6">
          <li>
            <Trans>
              <OutsideLink
                inline
                href="https://console.cloud.google.com/apis/library/pubsub.googleapis.com"
              >
                Turn on the Pub/Sub API
              </OutsideLink>{" "}
              in the project of this connection.
            </Trans>
          </li>
          <li>
            <Trans>
              <OutsideLink
                inline
                href="https://console.cloud.google.com/cloudpubsub/topic/list"
              >
                Create a topic
              </OutsideLink>{" "}
              and give this account the Pub/Sub Publisher role on it:
            </Trans>
            <CopyValue wrap value={PUBLISHER} label={t`Copy account`} />
          </li>
          <li>
            <Trans>
              <OutsideLink
                inline
                href="https://console.cloud.google.com/iam-admin/serviceaccounts"
              >
                Create a service account
              </OutsideLink>{" "}
              without any roles.
            </Trans>
          </li>
          <li>
            <Trans>
              <OutsideLink
                inline
                href="https://console.cloud.google.com/cloudpubsub/subscription/list"
              >
                Add a push subscription
              </OutsideLink>{" "}
              to the topic. Turn on authentication with that service account,
              and use this endpoint:
            </Trans>
            <CopyValue wrap value={source.endpoint} label={t`Copy endpoint`} />
          </li>
        </ol>
      </Part>
      <form
        id={id}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <SetupField
          id={`${id}-topic`}
          label={t`Topic name`}
          value={topic}
          placeholder="projects/my-project/topics/gmail"
          problem={topicProblem}
          input={topicInput}
          onChange={(value) => {
            setTopic(value);
            if (topicProblem) setProblem(null);
          }}
        />
        <SetupField
          id={`${id}-account`}
          label={t`Service account email`}
          type="email"
          value={account}
          problem={accountProblem}
          input={accountInput}
          onChange={(value) => {
            setAccount(value);
            if (accountProblem) setProblem(null);
          }}
        />
        {problem === "failed" && (
          <div role="alert">
            <Attention
              danger
            >{t`Could not save the setup. Try again.`}</Attention>
          </div>
        )}
      </form>
    </SettingsDialog>
  );
}

function SetupField({
  type = "text",
  id,
  label,
  value,
  placeholder,
  problem,
  input,
  onChange,
}: {
  id: string;
  type?: "text" | "email";
  label: ReactNode;
  value: string;
  placeholder?: string;
  problem: string | null;
  input: React.RefObject<HTMLInputElement | null>;
  onChange: (value: string) => void;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        ref={input}
        type={type}
        inputMode={type}
        value={value}
        placeholder={placeholder}
        autoCapitalize="none"
        spellCheck={false}
        aria-invalid={problem !== null}
        aria-describedby={problem === null ? undefined : `${id}-problem`}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {problem !== null && (
        <div id={`${id}-problem`} role="alert">
          <Attention danger>{problem}</Attention>
        </div>
      )}
    </Field>
  );
}
