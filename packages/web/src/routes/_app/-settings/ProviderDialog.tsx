import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  isCatalogProviderId,
  type ModelProviderDto,
  type ModelProviderId,
  type ModelSettingsDto,
  type ProviderDraft,
  type ProviderOptions,
  type ProviderRef,
  type ProviderTestDto,
} from "@/definitions/models.defn";
import { useModelSettingsUpdate } from "@/lib/modelSettings";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import { EndpointForm } from "./EndpointForm";
import { CatalogDetails } from "./ModelCatalog";
import { SignInPanel } from "./ModelSignIn";
import { ApiKeyField, TestResult } from "./ProviderFields";
import { ProviderIcon } from "./ProviderIcon";
import {
  hasPrivacyOptions,
  ProviderOptionsFields,
} from "./ProviderOptionsFields";
import { ProviderSelect } from "./ProviderSelect";
import { DeleteProviderNote } from "./ProviderUsage";
import { WarningNote } from "./SettingsWarning";

export type ProviderDialogTarget =
  | { mode: "add" }
  | {
      mode: "edit";
      provider: ProviderRef;
    };

type CatalogProviderDto = ModelProviderDto & { id: ModelProviderId };

function isCatalogProvider(
  provider: ModelProviderDto,
): provider is CatalogProviderDto {
  return isCatalogProviderId(provider.id);
}

const ENDPOINT_CHOICE = "endpoint";

export function ProviderDialog({
  finalFocus,
  target,
  settings,
  now,
  onClose,
}: {
  target: ProviderDialogTarget | null;
  finalFocus: () => boolean | HTMLElement;
  settings: ModelSettingsDto;
  now: number;
  onClose: () => void;
}) {
  const editing =
    target?.mode === "edit"
      ? settings.providers.find((provider) => provider.id === target.provider)
      : undefined;

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        finalFocus={finalFocus}
        showCloseButton={false}
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-5 overflow-y-auto sm:max-w-136"
      >
        {target?.mode === "add" ? (
          <AddProvider settings={settings} onDone={onClose} />
        ) : editing === undefined ? null : (
          <>
            <DialogTitle className="flex items-center gap-2">
              <ProviderIcon provider={editing.id} />
              {editing.name}
            </DialogTitle>
            {isCatalogProvider(editing) ? (
              <ProviderForm
                provider={editing}
                settings={settings}
                adding={editing.status === "none"}
                details={
                  editing.catalog === null ? null : (
                    <CatalogDetails
                      settings={settings}
                      provider={editing}
                      catalog={editing.catalog}
                      claudeVersion={settings.claudeCode.version}
                      now={now}
                    />
                  )
                }
                onDone={onClose}
              />
            ) : (
              <EndpointForm
                provider={editing}
                settings={settings}
                onDone={onClose}
              />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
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
  const [chosen, setChosen] = useState<
    ModelProviderId | typeof ENDPOINT_CHOICE | null
  >(null);
  const available = [
    ...settings.providers
      .filter(isCatalogProvider)
      .filter(
        (provider) => provider.status === "none" || provider.id === chosen,
      ),
    { id: ENDPOINT_CHOICE, name: t`OpenAI-compatible endpoint` } as const,
  ];
  const provider = settings.providers
    .filter(isCatalogProvider)
    .find((item) => item.id === chosen);

  return (
    <>
      <DialogTitle>
        <Trans>Add provider</Trans>
      </DialogTitle>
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
      {chosen === ENDPOINT_CHOICE ? (
        <EndpointForm provider={null} settings={settings} onDone={onDone} />
      ) : provider === undefined ? (
        <div className="flex justify-end">
          <DialogClose render={<Button type="button" variant="outline" />}>
            <Trans>Cancel</Trans>
          </DialogClose>
        </div>
      ) : (
        <ProviderForm
          key={provider.id}
          provider={provider}
          settings={settings}
          adding
          details={null}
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
  details,
  onDone,
}: {
  provider: CatalogProviderDto;
  settings: ModelSettingsDto;
  adding: boolean;
  details: ReactNode;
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
      {details}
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
              <DeleteProviderNote settings={settings} provider={provider} />
            </ConfirmDialog>
          </>
        )}
        <div className="ms-auto flex flex-wrap gap-2">
          <DialogClose render={<Button type="button" variant="outline" />}>
            <Trans>Cancel</Trans>
          </DialogClose>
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
  const labelId = useId();
  const choices: { value: Method; label: ReactNode }[] = [
    { value: "signIn", label: <Trans>ChatGPT plan</Trans> },
    { value: "apiKey", label: <Trans>API key</Trans> },
  ];
  return (
    <div className="flex flex-col gap-2">
      <p id={labelId} className="mb-2 text-sm font-semibold">
        <Trans>Sign-in method</Trans>
      </p>
      <RadioGroup
        aria-labelledby={labelId}
        value={method}
        onValueChange={(next) => {
          onChange(next as Method);
        }}
        className="gap-2"
      >
        {choices.map((choice) => (
          <label key={choice.value} className="flex items-center gap-2 text-sm">
            <RadioGroupItem value={choice.value} />
            {choice.label}
          </label>
        ))}
      </RadioGroup>
    </div>
  );
}
