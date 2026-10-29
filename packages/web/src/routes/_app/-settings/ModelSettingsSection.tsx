import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { itemCardClass } from "@/components/layout/item";
import { PageSection } from "@/components/layout/section";
import { LoadState, StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldHelp,
  FieldLabel,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  AgentSelection,
  ModelDto,
  ModelProviderDto,
  ModelSettingsDto,
  ProviderRef,
  SetModelsInput,
  ThinkingLevel,
} from "@/definitions/models.defn";
import {
  modelSettingsQueryKey,
  useModelSettingsUpdate,
} from "@/lib/modelSettings";
import { client } from "@/lib/orpc";

import { ModelPicker } from "./ModelPicker";
import { ProviderDialog, type ProviderDialogTarget } from "./ProviderDialog";
import { ProviderIcon } from "./ProviderIcon";
import { ProviderSelect } from "./ProviderSelect";
import { WarningNote } from "./SettingsWarning";

export function ModelSettingsSection() {
  const settings = useQuery({
    queryKey: modelSettingsQueryKey,
    queryFn: () => client.models.get(),
  });

  if (settings.data === undefined) {
    return (
      <ProvidersSectionFrame>
        <LoadState
          failed={settings.isError && !settings.isFetching}
          onRetry={() => void settings.refetch()}
          loading={<Trans>Loading model settings…</Trans>}
          error={<Trans>Could not load model settings. Try again.</Trans>}
        />
      </ProvidersSectionFrame>
    );
  }

  return (
    <>
      <ProvidersSection settings={settings.data} />
      <ModelsSection settings={settings.data} />
    </>
  );
}

function ProvidersSectionFrame({ children }: { children: ReactNode }) {
  return (
    <PageSection
      title={<Trans>Model providers</Trans>}
      description={
        <Trans>
          Add an API key or sign in to use the models of a provider. Keys stay
          on the server and are never shown again.
        </Trans>
      }
    >
      {children}
    </PageSection>
  );
}

function isConfigured(provider: ModelProviderDto) {
  return provider.status !== "none";
}

function ProvidersSection({ settings }: { settings: ModelSettingsDto }) {
  const [target, setTarget] = useState<ProviderDialogTarget | null>(null);
  const configured = settings.providers.filter(isConfigured);

  return (
    <ProvidersSectionFrame>
      {configured.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>No providers yet.</Trans>
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {configured.map((provider) => (
            <li key={provider.id}>
              <ProviderBar
                provider={provider}
                settings={settings}
                onEdit={() => {
                  setTarget({ mode: "edit", provider: provider.id });
                }}
              />
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setTarget({ mode: "add" });
          }}
        >
          <PlusIcon aria-hidden />
          <Trans>Add provider</Trans>
        </Button>
      </div>
      <ProviderDialog
        target={target}
        settings={settings}
        onClose={() => {
          setTarget(null);
        }}
      />
    </ProvidersSectionFrame>
  );
}

function ProviderBar({
  provider,
  settings,
  onEdit,
}: {
  provider: ModelProviderDto;
  settings: ModelSettingsDto;
  onEdit: () => void;
}) {
  const { t } = useLingui();
  const name = provider.name;
  const details = providerDetails(provider, settings).map((detail) =>
    t(detail),
  );
  if (provider.endpoint !== null) {
    details.push(new URL(provider.endpoint.baseUrl).host);
  }

  return (
    <div
      className={cn(
        itemCardClass,
        "min-h-14 flex-row items-center gap-3 px-4 py-2.5",
      )}
    >
      <ProviderIcon provider={provider.id} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium break-words">{name}</span>
        <span className="text-sm break-words text-muted-foreground">
          {details.join(" · ")}
        </span>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t`Edit ${name}`}
        onClick={onEdit}
      >
        <EllipsisIcon aria-hidden />
      </Button>
    </div>
  );
}

function providerDetails(
  provider: ModelProviderDto,
  settings: ModelSettingsDto,
): MessageDescriptor[] {
  const details: MessageDescriptor[] = [
    provider.status === "apiKey"
      ? msg`API key`
      : provider.status === "noKey"
        ? msg`No key`
        : provider.status === "chatgpt"
          ? msg`ChatGPT plan`
          : msg`Signed in`,
  ];
  const { openrouter, anthropic, openai } = settings.options;
  if (provider.id === "openrouter") {
    if (openrouter.region === "eu") details.push(msg`Europe`);
    if (openrouter.region === "us") details.push(msg`United States`);
    if (openrouter.zdr) details.push(msg`Zero data retention`);
    if (openrouter.denyDataCollection) details.push(msg`No data collection`);
  }
  if (provider.id === "anthropic" && anthropic.inferenceGeo === "us") {
    details.push(msg`United States`);
  }
  if (provider.id === "openai" && provider.status === "apiKey") {
    if (openai.region === "eu") details.push(msg`Europe`);
    if (openai.region === "us") details.push(msg`United States`);
  }
  return details;
}

type SlotDraft = {
  provider: ProviderRef | null;
  model: ModelDto | null;
  level: ThinkingLevel | null;
};

function draftOf(
  selection: AgentSelection | null,
  providers: ModelProviderDto[],
): SlotDraft {
  if (selection === null) return { provider: null, model: null, level: null };
  const provider = providers.find((item) => item.id === selection.provider);
  return {
    provider: selection.provider,
    model:
      provider?.models.find((model) => model.id === selection.modelId) ?? null,
    level: selection.thinkingLevel,
  };
}

function selectionOf(draft: SlotDraft): AgentSelection | null {
  if (draft.provider === null || draft.model === null || draft.level === null) {
    return null;
  }
  return {
    provider: draft.provider,
    modelId: draft.model.id,
    thinkingLevel: draft.level,
  };
}

function sameSelection(a: AgentSelection | null, b: AgentSelection | null) {
  return (
    a?.provider === b?.provider &&
    a?.modelId === b?.modelId &&
    a?.thinkingLevel === b?.thinkingLevel
  );
}

function ModelsSection({ settings }: { settings: ModelSettingsDto }) {
  const { i18n } = useLingui();
  const update = useModelSettingsUpdate();
  const warningId = useId();
  const [primary, setPrimary] = useState(() =>
    draftOf(settings.primary, settings.providers),
  );
  const [fallback, setFallback] = useState(() =>
    draftOf(settings.fallback, settings.providers),
  );
  const [feedback, setFeedback] = useState<"saved" | "error" | null>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const mutation = useMutation({
    mutationFn: (input: SetModelsInput) => client.models.setModels(input),
  });

  const primarySelection = selectionOf(primary);
  const fallbackSelection = selectionOf(fallback);
  const fallbackComplete =
    fallback.provider === null || fallbackSelection !== null;
  const sameModel =
    primarySelection !== null &&
    fallbackSelection !== null &&
    primarySelection.provider === fallbackSelection.provider &&
    primarySelection.modelId === fallbackSelection.modelId;
  const changed =
    !sameSelection(primarySelection, settings.primary) ||
    !sameSelection(fallbackSelection, settings.fallback);
  const canSave =
    primarySelection !== null && fallbackComplete && !sameModel && changed;

  async function save() {
    if (!canSave || mutation.isPending) return;
    setFeedback(null);
    try {
      update(
        await mutation.mutateAsync({
          primary: primarySelection,
          fallback: fallbackSelection,
        }),
      );
      setFeedback("saved");
    } catch {
      flushSync(() => {
        setFeedback("error");
      });
      feedbackRef.current?.focus();
    }
  }

  const configured = settings.providers.filter(isConfigured);
  const warning = settings.ready ? null : settings.primary === null ? (
    <Trans>
      Choose a primary model. The assistant does not answer until one is set.
    </Trans>
  ) : (
    <Trans>
      The provider of the primary model is not set up. Add it under Model
      providers.
    </Trans>
  );
  const active = settings.fallbackActive;
  const until =
    active === null
      ? null
      : new Intl.DateTimeFormat(i18n.locale, { timeStyle: "short" }).format(
          new Date(active.until),
        );
  const error = active?.error ?? "";

  return (
    <PageSection
      title={<Trans>Models</Trans>}
      description={
        <Trans>
          The assistant and its subagents use the primary model. When it fails,
          they answer with the fallback model and stay on it for 10 minutes
          before they try the primary again. A conversation that is too long for
          the model does not switch.
        </Trans>
      }
    >
      {active === null ? null : (
        <WarningNote>
          <Trans>
            The primary model failed ({error}). The assistant uses the fallback
            model until {until}.
          </Trans>
        </WarningNote>
      )}
      {configured.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>Add a provider to choose its models.</Trans>
        </p>
      ) : (
        <form
          className="flex max-w-xl flex-col gap-6"
          aria-describedby={warning === null ? undefined : warningId}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {warning === null ? null : (
            <WarningNote id={warningId}>{warning}</WarningNote>
          )}
          <ModelSlot
            legend={<Trans>Primary</Trans>}
            providers={settings.providers}
            savedProvider={settings.primary?.provider ?? null}
            draft={primary}
            optional={false}
            disabled={mutation.isPending}
            onChange={(next) => {
              setPrimary(next);
              setFeedback(null);
            }}
          />
          <ModelSlot
            legend={<Trans>Fallback</Trans>}
            providers={settings.providers}
            savedProvider={settings.fallback?.provider ?? null}
            draft={fallback}
            optional
            disabled={mutation.isPending}
            onChange={(next) => {
              setFallback(next);
              setFeedback(null);
            }}
          />
          {sameModel ? (
            <FieldError>
              <Trans>
                Choose a fallback model that differs from the primary.
              </Trans>
            </FieldError>
          ) : null}
          <div className="flex flex-col items-start gap-3">
            <Button
              type="submit"
              isPending={mutation.isPending}
              disabled={!canSave}
            >
              <Trans>Save models</Trans>
            </Button>
            <StatusMessage
              ref={feedbackRef}
              tone={feedback === "error" ? "error" : "muted"}
            >
              {feedback === "saved" ? (
                <Trans>Models saved.</Trans>
              ) : feedback === "error" ? (
                <Trans>Could not save the models. Try again.</Trans>
              ) : null}
            </StatusMessage>
          </div>
        </form>
      )}
    </PageSection>
  );
}

function defaultLevel(
  model: ModelDto,
  previous: ThinkingLevel | null,
): ThinkingLevel {
  const levels = model.thinkingLevels;
  if (previous !== null && levels.includes(previous)) return previous;
  if (levels.includes("medium")) return "medium";
  return levels[0] ?? "off";
}

function ModelSlot({
  legend,
  providers,
  savedProvider,
  draft,
  optional,
  disabled,
  onChange,
}: {
  legend: ReactNode;
  providers: ModelProviderDto[];
  savedProvider: ProviderRef | null;
  draft: SlotDraft;
  optional: boolean;
  disabled: boolean;
  onChange: (draft: SlotDraft) => void;
}) {
  const { t } = useLingui();
  const ids = { provider: useId(), model: useId(), level: useId() };
  const levelItems = (draft.model?.thinkingLevels ?? []).map((level) => ({
    value: level,
    label: t(thinkingLabels[level]),
  }));
  const choices = providers
    .filter(
      (provider) =>
        isConfigured(provider) ||
        provider.id === draft.provider ||
        provider.id === savedProvider,
    )
    .map((provider) => {
      const name = provider.name;
      return {
        id: provider.id,
        name: isConfigured(provider) ? name : t`${name} (not set up)`,
      };
    });
  const provider = providers.find((item) => item.id === draft.provider);

  return (
    <fieldset className="flex flex-col gap-4">
      <legend className="mb-3 text-base font-semibold">{legend}</legend>
      <Field>
        <FieldLabel htmlFor={ids.provider}>
          <Trans>Provider</Trans>
        </FieldLabel>
        <ProviderSelect
          id={ids.provider}
          providers={choices}
          value={draft.provider}
          placeholder={t`Choose a provider`}
          {...(optional ? { noneLabel: t`No fallback` } : {})}
          disabled={disabled}
          onChange={(next) => {
            onChange({ provider: next, model: null, level: null });
          }}
        />
      </Field>
      {provider === undefined ? null : (
        <>
          <Field>
            <FieldLabel htmlFor={ids.model}>
              <Trans>Model</Trans>
            </FieldLabel>
            <ModelPicker
              id={ids.model}
              models={provider.models}
              value={draft.model}
              disabled={disabled}
              onChange={(model) => {
                onChange({
                  ...draft,
                  model,
                  level:
                    model === null ? null : defaultLevel(model, draft.level),
                });
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.level}>
              <Trans>Thinking level</Trans>
            </FieldLabel>
            <Select
              items={levelItems}
              value={draft.level}
              disabled={disabled || draft.model === null}
              onValueChange={(level) => {
                if (level !== null) onChange({ ...draft, level });
              }}
            >
              <SelectTrigger id={ids.level}>
                <SelectValue placeholder={t`Choose a model`} />
              </SelectTrigger>
              <SelectContent>
                {levelItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldHelp>
              <Trans>Higher levels think longer and use more tokens.</Trans>
            </FieldHelp>
          </Field>
        </>
      )}
    </fieldset>
  );
}

const thinkingLabels: Record<ThinkingLevel, MessageDescriptor> = {
  off: msg`Off`,
  minimal: msg`Minimal`,
  low: msg`Low`,
  medium: msg`Medium`,
  high: msg`High`,
  xhigh: msg`Extra high`,
  max: msg`Maximum`,
};
