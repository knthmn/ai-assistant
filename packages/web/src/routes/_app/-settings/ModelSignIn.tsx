import { Trans } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLinkIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import { Field, FieldHelp, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { textLinkClass } from "@/components/ui/text-link";
import type {
  LoginMethod,
  LoginProviderId,
  ModelLoginEvent,
} from "@/definitions/models.defn";
import {
  modelSettingsQueryKey,
  modelStatusQueryKey,
} from "@/lib/modelSettings";
import { client } from "@/lib/orpc";

type FlowState = {
  flowId: string | null;
  authUrl: string | null;
  device: { userCode: string; verificationUri: string } | null;
  codeRequested: boolean;
  outcome: "pending" | "done" | "failed";
  failure: string | null;
};

const initialState: FlowState = {
  flowId: null,
  authUrl: null,
  device: null,
  codeRequested: false,
  outcome: "pending",
  failure: null,
};

function reduce(state: FlowState, event: ModelLoginEvent): FlowState {
  switch (event.type) {
    case "started":
      return { ...initialState, flowId: event.flowId };
    case "authUrl":
      return { ...state, authUrl: event.url };
    case "deviceCode":
      return {
        ...state,
        device: {
          userCode: event.userCode,
          verificationUri: event.verificationUri,
        },
      };
    case "codeRequested":
      return { ...state, codeRequested: true };
    case "progress":
      return state;
    case "done":
      return { ...state, outcome: "done" };
    case "failed":
      return { ...state, outcome: "failed", failure: event.message };
  }
}

export function SignInPanel({
  provider,
  signedIn,
}: {
  provider: LoginProviderId;
  signedIn: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const [method, setMethod] = useState<LoginMethod>("browser");
  const start = (next: LoginMethod) => {
    setMethod(next);
    setAttempt((current) => current + 1);
  };

  if (attempt === 0 && provider === "claude-code") {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm text-pretty text-muted-foreground">
          <Trans>
            Use your Claude Pro or Max plan. Requests run through Claude Code on
            the server.
          </Trans>
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            start("copyCode");
          }}
        >
          {signedIn ? (
            <Trans>Sign in to Claude again</Trans>
          ) : (
            <Trans>Sign in to Claude</Trans>
          )}
        </Button>
      </div>
    );
  }

  if (attempt === 0) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm text-pretty text-muted-foreground">
          {provider === "openai" ? (
            <Trans>
              Use your ChatGPT Go, Plus or Pro plan. You can set a weekly limit
              for this app in ChatGPT under Settings &gt; Usage.
            </Trans>
          ) : (
            <Trans>
              The legacy Codex login uses your ChatGPT plan through the Codex
              service. OpenAI can change it at any time.
            </Trans>
          )}
        </p>
        {provider === "openai" ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              start("browser");
            }}
          >
            {signedIn ? (
              <Trans>Sign in with ChatGPT again</Trans>
            ) : (
              <Trans>Continue with ChatGPT</Trans>
            )}
          </Button>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                start("browser");
              }}
            >
              <Trans>Sign in with the browser</Trans>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                start("deviceCode");
              }}
            >
              <Trans>Sign in with a device code</Trans>
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <SignInFlow
      key={attempt}
      provider={provider}
      method={method}
      onRetry={() => {
        setAttempt((current) => current + 1);
      }}
    />
  );
}

function SignInFlow({
  provider,
  method,
  onRetry,
}: {
  provider: LoginProviderId;
  method: LoginMethod;
  onRetry: () => void;
}) {
  const queryClient = useQueryClient();
  const [state, setState] = useState(initialState);

  useEffect(() => {
    const controller = new AbortController();
    async function run() {
      try {
        const events = await client.models.login(
          { provider, method },
          { signal: controller.signal },
        );
        for await (const event of events) {
          setState((current) => reduce(current, event));
          if (event.type === "done") {
            await queryClient.invalidateQueries({
              queryKey: modelSettingsQueryKey,
            });
            await queryClient.invalidateQueries({
              queryKey: modelStatusQueryKey,
            });
          }
        }
      } catch {
        if (controller.signal.aborted) return;
        setState((current) =>
          current.outcome === "pending"
            ? { ...current, outcome: "failed", failure: null }
            : current,
        );
      }
    }
    void run();
    return () => {
      controller.abort();
    };
  }, [provider, method, queryClient]);

  return (
    <div className="flex flex-col gap-3 rounded-lg bg-panel p-3">
      {state.outcome === "done" ? (
        <StatusMessage>
          <Trans>Signed in.</Trans>
        </StatusMessage>
      ) : state.outcome === "failed" ? (
        <div className="flex flex-col items-start gap-2">
          <StatusMessage tone="error">
            {state.failure === null ? (
              <Trans>The sign-in failed. Try again.</Trans>
            ) : (
              <FailureText failure={state.failure} />
            )}
          </StatusMessage>
          <Button type="button" variant="outline" onClick={onRetry}>
            <Trans>Try again</Trans>
          </Button>
        </div>
      ) : (
        <PendingSteps state={state} provider={provider} />
      )}
    </div>
  );
}

function FailureText({ failure }: { failure: string }) {
  return <Trans>The sign-in failed: {failure}</Trans>;
}

function PendingSteps({
  state,
  provider,
}: {
  state: FlowState;
  provider: LoginProviderId;
}) {
  if (state.device !== null) {
    return <DeviceCodeSteps device={state.device} />;
  }
  if (state.authUrl === null) {
    return (
      <StatusMessage>
        <Trans>Starting the sign-in…</Trans>
      </StatusMessage>
    );
  }
  if (provider === "claude-code") {
    return (
      <ol className="flex list-decimal flex-col gap-4 ps-5 text-sm">
        <li>
          <a
            href={state.authUrl}
            target="_blank"
            rel="noreferrer"
            className={textLinkClass}
          >
            <Trans>Open the Claude sign-in page</Trans>
            <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
          </a>
          <span className="block text-muted-foreground">
            <Trans>Sign in and allow access. Claude then shows a code.</Trans>
          </span>
        </li>
        <li>
          {state.codeRequested && state.flowId !== null ? (
            <AnswerForm
              flowId={state.flowId}
              label={<Trans>Paste the code</Trans>}
              help={
                <Trans>
                  Copy the code that Claude shows after you allow access.
                </Trans>
              }
            />
          ) : (
            <Trans>Wait for the next step.</Trans>
          )}
        </li>
      </ol>
    );
  }
  return (
    <ol className="flex list-decimal flex-col gap-4 ps-5 text-sm">
      <li>
        <a
          href={state.authUrl}
          target="_blank"
          rel="noreferrer"
          className={textLinkClass}
        >
          <Trans>Open the ChatGPT sign-in page</Trans>
          <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
        </a>
        <span className="block text-muted-foreground">
          {provider === "openai" ? (
            <Trans>Sign in and allow this app to use your plan.</Trans>
          ) : (
            <Trans>Sign in with your ChatGPT account.</Trans>
          )}
        </span>
      </li>
      <li>
        {state.codeRequested && state.flowId !== null ? (
          <AnswerForm
            flowId={state.flowId}
            label={<Trans>Paste the final redirect URL</Trans>}
            help={
              <RedirectHelp
                redirectOrigin={
                  provider === "openai"
                    ? "http://127.0.0.1:1455"
                    : "http://localhost:1455"
                }
              />
            }
          />
        ) : (
          <Trans>Wait for the next step.</Trans>
        )}
      </li>
    </ol>
  );
}

function RedirectHelp({ redirectOrigin }: { redirectOrigin: string }) {
  return (
    <Trans>
      After you sign in, the browser opens an address that starts with{" "}
      {redirectOrigin}. If that page does not load, copy the full address from
      the address bar.
    </Trans>
  );
}

function AnswerForm({
  flowId,
  label,
  help,
}: {
  flowId: string;
  label: ReactNode;
  help: ReactNode;
}) {
  const inputId = useId();
  const helpId = useId();
  const [value, setValue] = useState("");
  const [failed, setFailed] = useState(false);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const mutation = useMutation({
    mutationFn: (answer: string) =>
      client.models.answerLogin({ flowId, value: answer }),
  });

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const answer = value.trim();
        if (answer === "") return;
        setFailed(false);
        mutation.mutate(answer, {
          onError: () => {
            setFailed(true);
            feedbackRef.current?.focus();
          },
        });
      }}
    >
      <Field>
        <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
        <FieldHelp id={helpId}>{help}</FieldHelp>
        <Input
          id={inputId}
          value={value}
          aria-describedby={helpId}
          autoComplete="off"
          spellCheck={false}
          disabled={mutation.isPending || mutation.isSuccess}
          onChange={(event) => {
            setValue(event.target.value);
            setFailed(false);
          }}
        />
      </Field>
      <div className="flex flex-col items-start gap-2">
        <Button
          type="submit"
          isPending={mutation.isPending}
          disabled={value.trim() === "" || mutation.isSuccess}
        >
          <Trans>Finish sign-in</Trans>
        </Button>
        <StatusMessage ref={feedbackRef} tone={failed ? "error" : "muted"}>
          {failed ? (
            <Trans>
              The sign-in no longer waits for this answer. Start again.
            </Trans>
          ) : mutation.isSuccess ? (
            <Trans>Checking the sign-in…</Trans>
          ) : null}
        </StatusMessage>
      </div>
    </form>
  );
}

function DeviceCodeSteps({
  device,
}: {
  device: { userCode: string; verificationUri: string };
}) {
  const [copied, setCopied] = useState(false);

  return (
    <ol className="flex list-decimal flex-col gap-4 ps-5 text-sm">
      <li>
        <a
          href={device.verificationUri}
          target="_blank"
          rel="noreferrer"
          className={textLinkClass}
        >
          <Trans>Open the verification page</Trans>
          <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
        </a>
      </li>
      <li className="flex flex-col items-start gap-2">
        <Trans>Enter this code:</Trans>
        <div className="flex items-center gap-2">
          <code className="rounded-md bg-muted px-3 py-1.5 font-mono text-lg tracking-widest">
            {device.userCode}
          </code>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText(device.userCode).then(() => {
                setCopied(true);
              });
            }}
          >
            {copied ? <Trans>Code copied</Trans> : <Trans>Copy code</Trans>}
          </Button>
        </div>
      </li>
      <li>
        <Trans>The sign-in finishes here by itself.</Trans>
      </li>
    </ol>
  );
}
