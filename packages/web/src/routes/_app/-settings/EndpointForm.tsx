import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { DetailList } from "@/components/layout/item";
import { StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { DialogClose } from "@/components/ui/dialog";
import {
  CheckboxField,
  Field,
  FieldError,
  FieldHelp,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  ENDPOINT_CONTEXT_WINDOW_MAX,
  ENDPOINT_CONTEXT_WINDOW_MIN,
  ENDPOINT_DEFAULT_CONTEXT_WINDOW,
  ENDPOINT_DEFAULT_MAX_TOKENS,
  ENDPOINT_KEY_MAX_LENGTH,
  ENDPOINT_MODEL_ID_MAX_LENGTH,
  ENDPOINT_MODEL_NAME_MAX_LENGTH,
  ENDPOINT_MODELS_MAX,
  ENDPOINT_NAME_MAX_LENGTH,
  EndpointBaseUrl,
  EndpointDraft,
  endpointErrorTypes,
  type EndpointModelListDto,
  isCustomEndpointId,
  type EndpointModelListInput,
  type ModelProviderDto,
  type ModelSettingsDto,
  type ProviderTestDto,
  isSameEndpointOrigin,
} from "@/definitions/models.defn";
import { definedErrorCode } from "@/lib/definedErrorCode";
import { useModelSettingsUpdate } from "@/lib/modelSettings";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import { ApiKeyField, TestResult } from "./ProviderFields";
import { ProviderUsage, DeleteProviderNote } from "./ProviderUsage";

type ModelRow = {
  rowKey: string;
  id: string;
  name: string;
  contextWindow: string;
  maxTokens: string;
  images: boolean;
  reasoning: boolean;
};

let nextRowKey = 0;

function newRow(id = ""): ModelRow {
  nextRowKey += 1;
  return {
    rowKey: `row-${nextRowKey}`,
    id,
    name: "",
    contextWindow: String(ENDPOINT_DEFAULT_CONTEXT_WINDOW),
    maxTokens: String(ENDPOINT_DEFAULT_MAX_TOKENS),
    images: false,
    reasoning: false,
  };
}

function rowsOf(provider: ModelProviderDto | null): ModelRow[] {
  if (provider?.endpoint == null) return [newRow()];
  return provider.endpoint.models.map((model) => ({
    ...newRow(model.id),
    name: model.name === model.id ? "" : model.name,
    contextWindow: String(model.contextWindow),
    maxTokens: String(model.maxTokens),
    images: model.images,
    reasoning: model.reasoning,
  }));
}

function parseCount(value: string): number | undefined {
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  if (!/^\d{1,3}([\s,.'’_])\d{3}(?:\1\d{3})*$/.test(trimmed)) return undefined;
  return Number(trimmed.replace(/\D/g, ""));
}

type RowProblems = {
  id: "missing" | "duplicate" | "long" | null;
  name: boolean;
  contextWindow: boolean;
  maxTokens: boolean;
};

function rowProblems(rows: ModelRow[]): RowProblems[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const id = row.id.trim();
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return rows.map((row) => {
    const id = row.id.trim();
    const contextWindow = parseCount(row.contextWindow);
    const maxTokens = parseCount(row.maxTokens);
    const contextValid =
      contextWindow !== undefined &&
      contextWindow >= ENDPOINT_CONTEXT_WINDOW_MIN &&
      contextWindow <= ENDPOINT_CONTEXT_WINDOW_MAX;
    return {
      id:
        id === ""
          ? "missing"
          : id.length > ENDPOINT_MODEL_ID_MAX_LENGTH
            ? "long"
            : (counts.get(id) ?? 0) > 1
              ? "duplicate"
              : null,
      name: row.name.trim().length > ENDPOINT_MODEL_NAME_MAX_LENGTH,
      contextWindow: !contextValid,
      maxTokens:
        maxTokens === undefined ||
        maxTokens < 1 ||
        (contextValid && maxTokens > contextWindow),
    };
  });
}

function fieldId(formId: string, rowKey: string, field: string) {
  return `${formId}-${rowKey}-${field}`;
}

export function EndpointForm({
  provider,
  settings,
  onDone,
}: {
  provider: ModelProviderDto | null;
  settings: ModelSettingsDto;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const update = useModelSettingsUpdate();
  const endpoint = provider?.endpoint ?? null;
  const endpointId =
    provider !== null && isCustomEndpointId(provider.id)
      ? provider.id
      : undefined;
  const adding = provider === null;
  const [submitted, setSubmitted] = useState(false);
  const loadRequest = useRef(0);
  const [name, setName] = useState(endpoint?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(endpoint?.baseUrl ?? "");
  const [key, setKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [rows, setRows] = useState<ModelRow[]>(() => rowsOf(provider));
  const [loaded, setLoaded] = useState<string[] | null>(null);
  const [loadFailure, setLoadFailure] = useState<string | null>(null);
  const [test, setTest] = useState<ProviderTestDto | null>(null);
  const [failure, setFailure] = useState<ReactNode>(null);
  const failureRef = useRef<HTMLParagraphElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const formId = useId();
  const keyFieldId = useId();
  const ids = {
    name: useId(),
    nameHelp: useId(),
    nameError: useId(),
    baseUrl: useId(),
    baseUrlHelp: useId(),
    baseUrlError: useId(),
    load: useId(),
  };
  const keySaved =
    provider?.status === "apiKey" &&
    (endpoint === null ||
      isSameEndpointOrigin(endpoint.baseUrl, baseUrl.trim()));
  const keyDropped =
    provider?.status === "apiKey" && !keySaved && key.trim() === "";

  const trimmedKey = key.trim();
  const trimmedName = name.trim();
  const duplicateName =
    trimmedName !== "" &&
    settings.providers.some(
      (item) =>
        item.endpoint !== null &&
        item.id !== provider?.id &&
        item.name.toLowerCase() === trimmedName.toLowerCase(),
    );
  const nameProblem: "missing" | "long" | "duplicate" | null =
    trimmedName === ""
      ? submitted
        ? "missing"
        : null
      : trimmedName.length > ENDPOINT_NAME_MAX_LENGTH
        ? submitted
          ? "long"
          : null
        : duplicateName
          ? "duplicate"
          : null;
  const parsedUrl = EndpointBaseUrl.safeParse(baseUrl);
  const urlInvalid = submitted && !parsedUrl.success;
  const problems = rowProblems(rows);

  const parsed = EndpointDraft.safeParse({
    ...(endpointId === undefined ? {} : { id: endpointId }),
    name,
    baseUrl,
    models: rows.map((row) => ({
      id: row.id,
      name: row.name.trim() === "" ? row.id : row.name,
      contextWindow: parseCount(row.contextWindow) ?? 0,
      maxTokens: parseCount(row.maxTokens) ?? 0,
      images: row.images,
      reasoning: row.reasoning,
    })),
    ...(trimmedKey === "" ? {} : { key: trimmedKey }),
    ...(clearKey && keySaved && trimmedKey === "" ? { clearKey: true } : {}),
  });
  const draft = parsed.success && !duplicateName ? parsed.data : null;

  function changed() {
    setTest(null);
  }

  function fail(message: ReactNode) {
    flushSync(() => {
      setFailure(message);
    });
    failureRef.current?.focus();
  }

  const save = useMutation({
    mutationFn: (input: EndpointDraft) => client.models.saveEndpoint(input),
  });
  const testing = useMutation({
    mutationFn: (input: EndpointDraft) => client.models.testEndpoint(input),
  });
  const loading = useMutation({
    mutationFn: (input: EndpointModelListInput) =>
      client.models.listEndpointModels(input),
  });
  const removal = useMutation({
    mutationFn: (id: NonNullable<typeof endpointId>) =>
      client.models.removeEndpoint({ id }),
  });
  const busy = save.isPending || testing.isPending || removal.isPending;

  function firstInvalidField(): string | undefined {
    if (
      trimmedName === "" ||
      trimmedName.length > ENDPOINT_NAME_MAX_LENGTH ||
      duplicateName
    ) {
      return ids.name;
    }
    if (!parsedUrl.success) return ids.baseUrl;
    for (const [index, row] of rows.entries()) {
      const problem = problems[index];
      if (problem === undefined) continue;
      if (problem.id !== null) return fieldId(formId, row.rowKey, "id");
      if (problem.name) return fieldId(formId, row.rowKey, "name");
      if (problem.contextWindow) {
        return fieldId(formId, row.rowKey, "contextWindow");
      }
      if (problem.maxTokens) return fieldId(formId, row.rowKey, "maxTokens");
    }
    if (trimmedKey.length > ENDPOINT_KEY_MAX_LENGTH) return keyFieldId;
    return undefined;
  }

  function checked(): EndpointDraft | null {
    if (draft !== null) return draft;
    flushSync(() => {
      setSubmitted(true);
    });
    const invalid = firstInvalidField();
    if (invalid === undefined) {
      fail(<Trans>Some values are not valid. Check the fields.</Trans>);
    } else {
      document.getElementById(invalid)?.focus();
    }
    return null;
  }

  async function submit() {
    if (busy) return;
    const valid = checked();
    if (valid === null) return;
    setFailure(null);
    try {
      update(await save.mutateAsync(valid));
      onDone();
    } catch (error) {
      const code = definedErrorCode(error, endpointErrorTypes);
      fail(
        code === "DUPLICATE_NAME" ? (
          <Trans>Another endpoint has this name. Choose another name.</Trans>
        ) : code === "TOO_MANY_ENDPOINTS" ? (
          <Trans>There are too many endpoints. Delete one first.</Trans>
        ) : (
          <Trans>Could not save the endpoint. Try again.</Trans>
        ),
      );
    }
  }

  async function runTest() {
    if (busy) return;
    const valid = checked();
    if (valid === null) return;
    setFailure(null);
    setTest(null);
    try {
      setTest(await testing.mutateAsync(valid));
    } catch {
      fail(<Trans>Could not run the test. Try again.</Trans>);
    }
  }

  async function loadModels() {
    if (loading.isPending) return;
    if (!parsedUrl.success) {
      flushSync(() => {
        setSubmitted(true);
      });
      document.getElementById(ids.baseUrl)?.focus();
      return;
    }
    setLoadFailure(null);
    setLoaded(null);
    loadRequest.current += 1;
    const request = loadRequest.current;
    let result: EndpointModelListDto;
    try {
      result = await loading.mutateAsync({
        baseUrl: parsedUrl.data,
        ...(trimmedKey === "" ? {} : { key: trimmedKey }),
        ...(endpointId === undefined ||
        trimmedKey !== "" ||
        clearKey ||
        !keySaved
          ? {}
          : { id: endpointId }),
      });
    } catch {
      if (request !== loadRequest.current) return;
      setLoadFailure(t`Could not load the models. Try again.`);
      return;
    }
    if (request !== loadRequest.current) return;
    if (result.ok) {
      setLoaded(result.ids);
    } else {
      setLoaded(null);
      setLoadFailure(result.message);
    }
  }

  async function remove() {
    if (endpointId === undefined) return;
    setFailure(null);
    try {
      update(await removal.mutateAsync(endpointId));
      onDone();
    } catch {
      fail(<Trans>Could not delete the endpoint. Try again.</Trans>);
    }
  }

  function setRow(rowKey: string, change: Partial<ModelRow>) {
    setRows((current) =>
      current.map((row) =>
        row.rowKey === rowKey ? { ...row, ...change } : row,
      ),
    );
    changed();
  }

  function addLoadedRow(row: ModelRow) {
    if (atLimit) return;
    setRows((current) => {
      const empty = current.length === 1 && current[0]?.id.trim() === "";
      return [...(empty ? [] : current), row];
    });
    changed();
  }

  function invalidateLoad() {
    loadRequest.current += 1;
    setLoaded(null);
    setLoadFailure(null);
  }

  function removeRow(rowKey: string) {
    const index = rows.findIndex((row) => row.rowKey === rowKey);
    const next = rows[index + 1] ?? rows[index - 1];
    flushSync(() => {
      setRows((current) => current.filter((row) => row.rowKey !== rowKey));
    });
    changed();
    if (next !== undefined) {
      document.getElementById(fieldId(formId, next.rowKey, "id"))?.focus();
    }
  }

  const atLimit = rows.length >= ENDPOINT_MODELS_MAX;
  const modelsMax = ENDPOINT_MODELS_MAX;
  const present = new Set(rows.map((row) => row.id.trim()));
  const loadable = (loaded ?? []).filter((id) => !present.has(id));
  const displayName = trimmedName === "" ? t`the endpoint` : trimmedName;
  const nameMax = ENDPOINT_NAME_MAX_LENGTH;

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
      <Field>
        <FieldLabel htmlFor={ids.name}>
          <Trans>Name</Trans>
        </FieldLabel>
        <FieldHelp id={ids.nameHelp}>
          <Trans>Up to {nameMax} characters.</Trans>
        </FieldHelp>
        <Input
          id={ids.name}
          form={formId}
          value={name}
          aria-invalid={nameProblem === null ? undefined : true}
          aria-describedby={
            nameProblem === null
              ? ids.nameHelp
              : `${ids.nameHelp} ${ids.nameError}`
          }
          disabled={busy}
          onChange={(event) => {
            setName(event.target.value);
            changed();
          }}
        />
        {nameProblem === "missing" ? (
          <FieldError id={ids.nameError}>
            <Trans>Enter a name.</Trans>
          </FieldError>
        ) : nameProblem === "long" ? (
          <FieldError id={ids.nameError}>
            <Trans>Use at most {nameMax} characters.</Trans>
          </FieldError>
        ) : nameProblem === "duplicate" ? (
          <FieldError id={ids.nameError}>
            <Trans>Another endpoint has this name.</Trans>
          </FieldError>
        ) : null}
      </Field>
      <Field>
        <FieldLabel htmlFor={ids.baseUrl}>
          <Trans>Base URL</Trans>
        </FieldLabel>
        <FieldHelp id={ids.baseUrlHelp}>
          <Trans>
            The address of the OpenAI-compatible API. It usually ends in /v1,
            for example http://192.168.1.10:11434/v1.
          </Trans>
        </FieldHelp>
        <Input
          id={ids.baseUrl}
          form={formId}
          inputMode="url"
          value={baseUrl}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={urlInvalid || undefined}
          aria-describedby={
            urlInvalid
              ? `${ids.baseUrlHelp} ${ids.baseUrlError}`
              : ids.baseUrlHelp
          }
          disabled={busy}
          onChange={(event) => {
            setBaseUrl(event.target.value);
            invalidateLoad();
            changed();
          }}
        />
        {urlInvalid ? (
          <FieldError id={ids.baseUrlError}>
            <Trans>
              Enter an http or https address without a query or a user name.
            </Trans>
          </FieldError>
        ) : null}
      </Field>
      <ApiKeyField
        id={keyFieldId}
        invalid={submitted && trimmedKey.length > ENDPOINT_KEY_MAX_LENGTH}
        form={formId}
        name={displayName}
        value={key}
        saved={keySaved && !clearKey}
        optional
        replacedAddress={keyDropped}
        disabled={busy}
        onChange={(value) => {
          setKey(value);
          invalidateLoad();
          changed();
        }}
      />
      {keySaved ? (
        <CheckboxField
          checked={clearKey}
          disabled={busy || trimmedKey !== ""}
          label={<Trans>Remove the saved key</Trans>}
          onCheckedChange={(checked) => {
            setClearKey(checked);
            changed();
          }}
        />
      ) : null}
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-3 text-sm font-semibold">
          <Trans>Models</Trans>
        </legend>
        <p className="text-sm text-pretty text-muted-foreground">
          <Trans>
            Enter the limits of each model as the server runs it. A context
            window that is larger than the real one makes long conversations
            fail.
          </Trans>
        </p>
        <div className="flex flex-col gap-2">
          <div>
            <Button
              type="button"
              variant="outline"
              isPending={loading.isPending}
              disabled={busy}
              onClick={() => void loadModels()}
            >
              <Trans>Load models</Trans>
            </Button>
          </div>
          <StatusMessage tone={loadFailure === null ? "muted" : "error"}>
            {loadFailure ??
              (loaded === null ? null : loaded.length === 0 ? (
                <Trans>The endpoint lists no models.</Trans>
              ) : (
                <Plural
                  value={loaded.length}
                  one="The endpoint lists # model."
                  other="The endpoint lists # models."
                />
              ))}
          </StatusMessage>
          {loaded === null || loaded.length === 0 ? null : (
            <Field>
              <FieldLabel htmlFor={ids.load}>
                <Trans>Add a model from the endpoint</Trans>
              </FieldLabel>
              <LoadedModelPicker
                id={ids.load}
                ids={loadable}
                disabled={busy}
                onPick={(id) => {
                  addLoadedRow(newRow(id));
                }}
              />
            </Field>
          )}
        </div>
        <ul className="flex flex-col gap-3">
          {rows.map((row, index) => (
            <li key={row.rowKey}>
              <ModelRowFields
                row={row}
                problems={problems[index]}
                submitted={submitted}
                fieldIdOf={(field) => fieldId(formId, row.rowKey, field)}
                form={formId}
                disabled={busy}
                removable={rows.length > 1}
                onChange={(change) => {
                  setRow(row.rowKey, change);
                }}
                onRemove={() => {
                  removeRow(row.rowKey);
                }}
              />
            </li>
          ))}
        </ul>
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (atLimit) return;
              const row = newRow();
              flushSync(() => {
                setRows((current) => [...current, row]);
              });
              changed();
              document
                .getElementById(fieldId(formId, row.rowKey, "id"))
                ?.focus();
            }}
          >
            <PlusIcon aria-hidden />
            <Trans>Add model</Trans>
          </Button>
        </div>
        <StatusMessage>
          {atLimit ? (
            <Trans>An endpoint can have up to {modelsMax} models.</Trans>
          ) : null}
        </StatusMessage>
      </fieldset>
      {provider && (
        <DetailList>
          <ProviderUsage settings={settings} provider={provider} />
        </DetailList>
      )}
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
              <Trans>Delete endpoint</Trans>
            </Button>
            <ConfirmDialog
              open={confirmingDelete}
              onOpenChange={setConfirmingDelete}
              finalFocus={deleteRef}
              title={t`Delete ${displayName}?`}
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
            onClick={() => void runTest()}
          >
            <Trans>Test</Trans>
          </Button>
          <Button type="submit" form={formId} isPending={save.isPending}>
            {adding ? <Trans>Add endpoint</Trans> : <Trans>Save</Trans>}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ModelRowFields({
  row,
  problems,
  submitted,
  fieldIdOf,
  form,
  disabled,
  removable,
  onChange,
  onRemove,
}: {
  row: ModelRow;
  problems: RowProblems | undefined;
  submitted: boolean;
  fieldIdOf: (field: string) => string;
  form: string;
  disabled: boolean;
  removable: boolean;
  onChange: (change: Partial<ModelRow>) => void;
  onRemove: () => void;
}) {
  const { t, i18n } = useLingui();
  const format = new Intl.NumberFormat(i18n.locale);
  const minContext = format.format(ENDPOINT_CONTEXT_WINDOW_MIN);
  const maxContext = format.format(ENDPOINT_CONTEXT_WINDOW_MAX);
  const ids = {
    id: fieldIdOf("id"),
    idError: useId(),
    name: fieldIdOf("name"),
    nameError: useId(),
    contextWindow: fieldIdOf("contextWindow"),
    contextWindowError: useId(),
    maxTokens: fieldIdOf("maxTokens"),
    maxTokensError: useId(),
  };
  const label = row.id.trim() === "" ? t`new model` : row.id.trim();
  const idMax = ENDPOINT_MODEL_ID_MAX_LENGTH;
  const nameMax = ENDPOINT_MODEL_NAME_MAX_LENGTH;
  const idProblem = submitted ? (problems?.id ?? null) : null;
  const nameProblem = submitted && problems?.name === true;
  const contextProblem = submitted && problems?.contextWindow === true;
  const maxTokensProblem = submitted && problems?.maxTokens === true;

  return (
    <fieldset className="flex flex-col gap-4 rounded-lg border border-border p-3">
      <legend className="sr-only">
        <Trans>Model {label}</Trans>
      </legend>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field>
            <FieldLabel htmlFor={ids.id}>
              <Trans>Model ID</Trans>
            </FieldLabel>
            <Input
              id={ids.id}
              form={form}
              value={row.id}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={idProblem === null ? undefined : true}
              aria-describedby={idProblem === null ? undefined : ids.idError}
              disabled={disabled}
              onChange={(event) => {
                onChange({ id: event.target.value });
              }}
            />
          </Field>
        </div>
        {removable ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t`Remove ${label}`}
            disabled={disabled}
            onClick={onRemove}
          >
            <Trash2Icon aria-hidden />
          </Button>
        ) : null}
      </div>
      {idProblem === "duplicate" ? (
        <FieldError id={ids.idError}>
          <Trans>Another model has this ID.</Trans>
        </FieldError>
      ) : idProblem === "missing" ? (
        <FieldError id={ids.idError}>
          <Trans>Enter the model ID.</Trans>
        </FieldError>
      ) : idProblem === "long" ? (
        <FieldError id={ids.idError}>
          <Trans>Use at most {idMax} characters.</Trans>
        </FieldError>
      ) : null}
      <Field>
        <FieldLabel htmlFor={ids.name}>
          <Trans>Display name</Trans>
        </FieldLabel>
        <Input
          id={ids.name}
          form={form}
          value={row.name}
          placeholder={row.id}
          aria-invalid={nameProblem || undefined}
          aria-describedby={nameProblem ? ids.nameError : undefined}
          disabled={disabled}
          onChange={(event) => {
            onChange({ name: event.target.value });
          }}
        />
        {nameProblem ? (
          <FieldError id={ids.nameError}>
            <Trans>Use at most {nameMax} characters.</Trans>
          </FieldError>
        ) : null}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={ids.contextWindow}>
            <Trans>Context window (tokens)</Trans>
          </FieldLabel>
          <Input
            id={ids.contextWindow}
            form={form}
            inputMode="numeric"
            value={row.contextWindow}
            aria-invalid={contextProblem || undefined}
            aria-describedby={
              contextProblem ? ids.contextWindowError : undefined
            }
            disabled={disabled}
            onChange={(event) => {
              onChange({ contextWindow: event.target.value });
            }}
          />
          {contextProblem ? (
            <FieldError id={ids.contextWindowError}>
              <Trans>
                Enter a whole number from {minContext} to {maxContext}.
              </Trans>
            </FieldError>
          ) : null}
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.maxTokens}>
            <Trans>Maximum output (tokens)</Trans>
          </FieldLabel>
          <Input
            id={ids.maxTokens}
            form={form}
            inputMode="numeric"
            value={row.maxTokens}
            aria-invalid={maxTokensProblem || undefined}
            aria-describedby={maxTokensProblem ? ids.maxTokensError : undefined}
            disabled={disabled}
            onChange={(event) => {
              onChange({ maxTokens: event.target.value });
            }}
          />
          {maxTokensProblem ? (
            <FieldError id={ids.maxTokensError}>
              <Trans>
                Enter a whole number from 1 up to the context window.
              </Trans>
            </FieldError>
          ) : null}
        </Field>
      </div>
      <CheckboxField
        checked={row.images}
        disabled={disabled}
        label={<Trans>Accepts images</Trans>}
        onCheckedChange={(images) => {
          onChange({ images });
        }}
      />
      <CheckboxField
        checked={row.reasoning}
        disabled={disabled}
        label={<Trans>Supports thinking</Trans>}
        help={
          <Trans>
            Lets you choose a thinking level. Turn it on only when the server
            accepts a reasoning effort.
          </Trans>
        }
        onCheckedChange={(reasoning) => {
          onChange({ reasoning });
        }}
      />
    </fieldset>
  );
}

function LoadedModelPicker({
  id,
  ids,
  disabled,
  onPick,
}: {
  id: string;
  ids: string[];
  disabled: boolean;
  onPick: (id: string) => void;
}) {
  const { t } = useLingui();
  return (
    <Combobox
      items={ids}
      value={null}
      disabled={disabled}
      autoHighlight
      filter={(item: string, query: string) => {
        const needle = query.trim().toLowerCase();
        return needle === "" || item.toLowerCase().includes(needle);
      }}
      onValueChange={(next: string | null) => {
        if (next !== null) onPick(next);
      }}
    >
      <ComboboxInput
        id={id}
        placeholder={t`Search models`}
        triggerLabel={t`Show models`}
        disabled={disabled}
        className="w-full"
      />
      <ComboboxContent>
        <ComboboxEmpty>
          <Trans>No models match.</Trans>
        </ComboboxEmpty>
        <ComboboxList>
          {(item: string) => (
            <ComboboxItem key={item} value={item}>
              <span className="font-mono text-sm break-all">{item}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
