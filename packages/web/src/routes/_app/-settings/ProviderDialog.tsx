import { Dialog } from "@base-ui/react/dialog";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  Field,
  FieldHelp,
  FieldLabel,
  StatusMessage,
} from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  ModelProviderDto,
  ModelProviderId,
  ModelSettingsDto,
  ProviderDraft,
  ProviderOptions,
  ProviderTestDto,
} from "@/definitions/models.defn";
import { useModelSettingsUpdate } from "@/lib/modelSettings";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import { SignInPanel } from "./ModelSignIn";
import { ProviderIcon } from "./ProviderIcon";
import {
  hasPrivacyOptions,
  ProviderOptionsFields,
} from "./ProviderOptionsFields";
import { ProviderSelect } from "./ProviderSelect";
import { WarningNote } from "./SettingsWarning";

export type ProviderDialogTarget =
  | { mode: "add" }
  | {
      mode: "edit";
      provider: ModelProviderId;
    };

export function ProviderDialog({
  target,
  settings,
  onClose,
}: {
  target: ProviderDialogTarget | null;
  settings: ModelSettingsDto;
  onClose: () => void;
}) {
  const editing =
    target?.mode === "edit"
      ? settings.providers.find((provider) => provider.id === target.provider)
      : undefined;

  return (
    <Dialog.Root
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 min-h-dvh bg-black/40" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-5 overflow-y-auto rounded-xl bg-popover p-6 text-popover-foreground shadow-lg outline-none">
          {target?.mode === "add" ? (
            <AddProvider settings={settings} onDone={onClose} />
          ) : editing === undefined ? null : (
            <>
              <Dialog.Title className="flex items-center gap-2 text-lg font-semibold">
                <ProviderIcon provider={editing.id} />
                {editing.name}
              </Dialog.Title>
              <ProviderForm
                provider={editing}
                settings={settings}
                adding={false}
                onDone={onClose}
              />
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function AddProvider({
  settings,
  onDone,
}: {
  settings: ModelSettingsDto;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const selectId = useId();
  const [chosen, setChosen] = useState<ModelProviderId | null>(null);
  const available = settings.providers.filter(
    (provider) => provider.status === "none" || provider.id === chosen,
  );
  const provider = settings.providers.find((item) => item.id === chosen);

  return (
    <>
      <Dialog.Title className="text-lg font-semibold">
        <Trans>Add provider</Trans>
      </Dialog.Title>
      <Field>
        <FieldLabel htmlFor={selectId}>
          <Trans>Provider</Trans>
        </FieldLabel>
        <ProviderSelect
          id={selectId}
          providers={available}
          value={chosen}
          placeholder={t`Choose a provider`}
          onChange={setChosen}
        />
      </Field>
      {provider === undefined ? (
        <div className="flex justify-end">
          <Dialog.Close render={<Button type="button" variant="outline" />}>
            <Trans>Cancel</Trans>
          </Dialog.Close>
        </div>
      ) : (
        <ProviderForm
          key={provider.id}
          provider={provider}
          settings={settings}
          adding
          onDone={onDone}
        />
      )}
    </>
  );
}

type Method = "signIn" | "apiKey";

function initialMethod(provider: ModelProviderDto): Method {
  if (!provider.acceptsApiKey) return "signIn";
  if (provider.signIn === null) return "apiKey";
  return provider.status === "apiKey" ? "apiKey" : "signIn";
}

function isSignedIn(provider: ModelProviderDto) {
  return provider.status === "chatgpt" || provider.status === "oauth";
}

function ProviderForm({
  provider,
  settings,
  adding,
  onDone,
}: {
  provider: ModelProviderDto;
  settings: ModelSettingsDto;
  adding: boolean;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const update = useModelSettingsUpdate();
  const [method, setMethod] = useState<Method>(() => initialMethod(provider));
  const [key, setKey] = useState("");
  const [options, setOptions] = useState<ProviderOptions>(settings.options);
  const [test, setTest] = useState<ProviderTestDto | null>(null);
  const [failure, setFailure] = useState<ReactNode>(null);
  const failureRef = useRef<HTMLParagraphElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const formId = useId();

  const trimmedKey = key.trim();
  const usesKey = method === "apiKey";
  const showOptions =
    hasPrivacyOptions(provider.id) &&
    !(provider.id === "openai" && method === "signIn");
  const ready = usesKey
    ? trimmedKey !== "" || provider.status === "apiKey"
    : isSignedIn(provider);

  function draft(): ProviderDraft {
    return {
      provider: provider.id,
      ...(usesKey && trimmedKey !== "" ? { key: trimmedKey } : {}),
      ...(showOptions && hasPrivacyOptions(provider.id)
        ? { options: options[provider.id] }
        : {}),
    };
  }

  function fail(message: ReactNode) {
    flushSync(() => {
      setFailure(message);
    });
    failureRef.current?.focus();
  }

  const save = useMutation({
    mutationFn: (input: ProviderDraft) => client.models.saveProvider(input),
  });
  const testing = useMutation({
    mutationFn: (input: ProviderDraft) => client.models.testProvider(input),
  });
  const removal = useMutation({
    mutationFn: () => client.models.removeProvider({ provider: provider.id }),
  });
  const busy = save.isPending || testing.isPending || removal.isPending;

  async function submit() {
    if (!ready || busy) return;
    setFailure(null);
    try {
      update(await save.mutateAsync(draft()));
      onDone();
    } catch {
      fail(<Trans>Could not save the provider. Try again.</Trans>);
    }
  }

  async function runTest() {
    if (!ready || busy) return;
    setFailure(null);
    setTest(null);
    try {
      setTest(await testing.mutateAsync(draft()));
    } catch {
      fail(<Trans>Could not run the test. Try again.</Trans>);
    }
  }

  async function remove() {
    setFailure(null);
    try {
      update(await removal.mutateAsync());
      onDone();
    } catch {
      fail(<Trans>Could not delete the provider. Try again.</Trans>);
    }
  }

  const name = provider.name;
  return (
    <div className="flex flex-col gap-5">
      <form
        id={formId}
        className="hidden"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      />
      {provider.signIn !== null && provider.acceptsApiKey ? (
        <MethodChoice
          method={method}
          onChange={(next) => {
            setMethod(next);
            setTest(null);
          }}
        />
      ) : null}
      {usesKey ? (
        <ApiKeyField
          form={formId}
          name={name}
          value={key}
          saved={provider.status === "apiKey"}
          replacesSignIn={provider.status === "chatgpt"}
          disabled={busy}
          onChange={(value) => {
            setKey(value);
            setTest(null);
          }}
        />
      ) : provider.signIn === null ? null : (
        <>
          {provider.id === "claude-code" && !settings.claudeCode.found ? (
            <WarningNote>
              <Trans>
                Claude Code is not installed on the server, so Claude cannot
                answer. Install Claude Code, or set CLAUDE_PATH to the claude
                program, and restart the server.
              </Trans>
            </WarningNote>
          ) : null}
          <SignInPanel
            provider={provider.signIn}
            signedIn={isSignedIn(provider)}
          />
        </>
      )}
      {showOptions && hasPrivacyOptions(provider.id) ? (
        <ProviderOptionsFields
          provider={provider.id}
          options={options}
          onChange={(next) => {
            setOptions(next);
            setTest(null);
          }}
        />
      ) : null}
      <TestResult test={test} />
      <StatusMessage ref={failureRef} tone="error">
        {failure}
      </StatusMessage>
      <div className="flex flex-wrap items-center gap-2">
        {adding ? null : (
          <>
            <Button
              ref={deleteRef}
              type="button"
              variant="destructive"
              isPending={removal.isPending}
              onClick={() => {
                setConfirmingDelete(true);
              }}
            >
              <Trans>Delete provider</Trans>
            </Button>
            <ConfirmDialog
              open={confirmingDelete}
              onOpenChange={setConfirmingDelete}
              finalFocus={deleteRef}
              title={t`Delete ${name}?`}
              confirmLabel={t`Delete`}
              onConfirm={() => void remove()}
            >
              <Trans>
                The saved login of {name} is removed. The assistant cannot use
                its models until you add it again.
              </Trans>
            </ConfirmDialog>
          </>
        )}
        <div className="ms-auto flex flex-wrap gap-2">
          <Dialog.Close render={<Button type="button" variant="outline" />}>
            <Trans>Cancel</Trans>
          </Dialog.Close>
          <Button
            type="button"
            variant="outline"
            isPending={testing.isPending}
            disabled={!ready}
            onClick={() => void runTest()}
          >
            <Trans>Test</Trans>
          </Button>
          <Button
            type="submit"
            form={formId}
            isPending={save.isPending}
            disabled={!ready}
          >
            {adding ? <Trans>Add provider</Trans> : <Trans>Save</Trans>}
          </Button>
        </div>
      </div>
    </div>
  );
}

function MethodChoice({
  method,
  onChange,
}: {
  method: Method;
  onChange: (method: Method) => void;
}) {
  const name = useId();
  const choices: { value: Method; label: ReactNode }[] = [
    { value: "signIn", label: <Trans>ChatGPT plan</Trans> },
    { value: "apiKey", label: <Trans>API key</Trans> },
  ];
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-semibold">
        <Trans>Sign-in method</Trans>
      </legend>
      {choices.map((choice) => (
        <label key={choice.value} className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name={name}
            value={choice.value}
            checked={method === choice.value}
            className="size-4"
            onChange={() => {
              onChange(choice.value);
            }}
          />
          {choice.label}
        </label>
      ))}
    </fieldset>
  );
}

function ApiKeyField({
  form,
  name,
  value,
  saved,
  replacesSignIn,
  disabled,
  onChange,
}: {
  form: string;
  name: string;
  value: string;
  saved: boolean;
  replacesSignIn: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const inputId = useId();
  const helpId = useId();
  return (
    <Field>
      <FieldLabel htmlFor={inputId}>
        <Trans>{name} API key</Trans>
      </FieldLabel>
      <FieldHelp id={helpId}>
        {saved ? (
          <Trans>A key is saved. Leave this blank to keep it.</Trans>
        ) : replacesSignIn ? (
          <Trans>Saving a key replaces the ChatGPT sign-in.</Trans>
        ) : (
          <Trans>The key is stored on the server only.</Trans>
        )}
      </FieldHelp>
      <Input
        id={inputId}
        form={form}
        type="password"
        value={value}
        placeholder={saved ? "••••••••" : undefined}
        aria-describedby={helpId}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </Field>
  );
}

function TestResult({ test }: { test: ProviderTestDto | null }) {
  if (test === null) return <StatusMessage>{null}</StatusMessage>;
  if (test.ok) {
    const model = test.model;
    const seconds = (test.durationMs / 1000).toFixed(1);
    return (
      <StatusMessage>
        <Trans>
          The test worked: {model} answered in {seconds} s.
        </Trans>
      </StatusMessage>
    );
  }
  const model = test.model;
  const message = test.message;
  return (
    <StatusMessage tone="error">
      {model === null ? (
        <Trans>The test failed: {message}</Trans>
      ) : (
        <Trans>
          The test with {model} failed: {message}
        </Trans>
      )}
    </StatusMessage>
  );
}
