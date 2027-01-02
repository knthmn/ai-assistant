import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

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
import { Field, FieldHelp, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ModelChoice,
  type ModelSettingsDto,
  type ModelProviderDto,
  type TierSlotRole,
  type ModelDto,
  type AgentSelection,
  type TierSlotSetInput,
  type ThinkingLevel,
} from "@/definitions/models.defn";
import { useModelSettingsUpdate } from "@/lib/modelSettings";
import { client } from "@/lib/orpc";

import { thinkingLabels, tierLabels } from "./modelLabels";
import { ModelPicker } from "./ModelPicker";
import { ProviderIcon } from "./ProviderIcon";
import { SettingsDialog } from "./SettingsDialog";

export type SlotTarget = { tier: ModelChoice; role: TierSlotRole };
function sameSelection(a: AgentSelection | null, b: AgentSelection | null) {
  return (
    a?.provider === b?.provider &&
    a?.modelId === b?.modelId &&
    a?.thinkingLevel === b?.thinkingLevel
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

export function ModelChoiceDialog({
  settings,
  target,
  onDone,
}: {
  settings: ModelSettingsDto;
  target: SlotTarget;
  onDone: (saved: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const update = useModelSettingsUpdate();
  const { tier, role } = target;
  const slot = settings.tiers[tier];
  const primary = role === "primary";
  const saved = slot?.[role] ?? null;
  const other = slot?.[primary ? "fallback" : "primary"];
  const inherited = primary && tier !== "medium" && slot === null;
  const initial = saved ?? (inherited ? settings.tiers.medium?.primary : null);
  const providers = settings.providers.filter(
    (provider) => provider.status !== "none",
  );
  const [providerId, setProviderId] = useState(initial?.provider);
  const [modelId, setModelId] = useState(initial?.modelId);
  const [level, setLevel] = useState(initial?.thinkingLevel ?? null);
  const provider = providers.find((item) => item.id === providerId);
  const model = provider?.models.find((item) => item.id === modelId);
  const levelItems = (model?.thinkingLevels ?? []).map((value) => ({
    value,
    label: t(thinkingLabels[value]),
  }));
  const ids = {
    provider: useId(),
    level: useId(),
    help: useId(),
    clear: useId(),
  };
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  function fail(message: string) {
    flushSync(() => {
      setFailure(message);
    });
    errorRef.current?.focus();
  }
  const mutation = useMutation({
    mutationFn: (input: TierSlotSetInput) => client.models.setTierSlot(input),
    onSuccess: (settings) => {
      update(settings);
      onDone(true);
    },
    onError: () => {
      fail(t`Could not save the model. Try again.`);
    },
  });
  const pending = mutation.isPending;
  const name = tier === "assistant" ? t`the assistant` : t(tierLabels[tier]);
  const canClear = saved !== null && !(primary && tier === "medium");
  const same =
    other != null &&
    other.provider === provider?.id &&
    other.modelId === modelId;
  const error = same
    ? primary
      ? t`Choose a primary model that differs from the fallback.`
      : t`Choose a fallback model that differs from the primary.`
    : null;
  const followers = ModelChoice.options
    .filter((choice) => choice !== "medium" && settings.tiers[choice] === null)
    .map((choice) =>
      choice === "assistant" ? t`the assistant` : t(tierLabels[choice]),
    );
  const affected = new Intl.ListFormat(i18n.locale).format(followers);
  const selection: AgentSelection | null =
    provider && model && level !== null && model.thinkingLevels.includes(level)
      ? { provider: provider.id, modelId: model.id, thinkingLevel: level }
      : null;
  function submit(next: AgentSelection | null) {
    if (pending) return;
    if (sameSelection(next, saved)) {
      onDone(false);
      return;
    }
    setFailure(null);
    mutation.mutate({ ...target, selection: next });
  }
  return (
    <SettingsDialog
      title={primary ? t`Model for ${name}` : t`Fallback for ${name}`}
      busy={pending}
      onClose={() => {
        onDone(false);
      }}
      footer={
        <>
          {canClear && (
            <Button
              className="-ms-2.5 me-auto"
              type="button"
              variant="ghost"
              disabled={pending}
              aria-describedby={primary ? ids.clear : undefined}
              onClick={() => {
                submit(null);
              }}
            >
              {primary ? (
                <Trans>Same as Medium</Trans>
              ) : (
                <Trans>Remove fallback</Trans>
              )}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => {
              onDone(false);
            }}
          >
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="button"
            disabled={same}
            isPending={pending}
            onClick={() => {
              if (selection === null)
                fail(t`Choose a provider, a model and a thinking level.`);
              else submit(selection);
            }}
          >
            <Trans>Save</Trans>
          </Button>
        </>
      }
    >
      {inherited && (
        <p className="text-sm">
          <Trans>
            Saving stops following Medium. This choice then has no fallback
            until you choose one.
          </Trans>
        </p>
      )}
      <Field>
        <FieldLabel htmlFor={ids.provider}>
          <Trans>Provider</Trans>
        </FieldLabel>
        <Combobox
          items={providers}
          value={provider ?? null}
          disabled={pending}
          autoHighlight
          itemToStringLabel={(item: ModelProviderDto) => item.name}
          itemToStringValue={(item: ModelProviderDto) => item.id}
          isItemEqualToValue={(a: ModelProviderDto, b: ModelProviderDto) =>
            a.id === b.id
          }
          onValueChange={(item: ModelProviderDto | null) => {
            if (item?.id !== providerId) {
              setProviderId(item?.id);
              setModelId(undefined);
              setFailure(null);
            }
          }}
        >
          <ComboboxInput
            id={ids.provider}
            placeholder={t`Find a provider`}
            triggerLabel={t`Show providers`}
            className="w-full pointer-coarse:h-11"
          />
          <ComboboxContent>
            <ComboboxEmpty>
              <Trans>No providers match.</Trans>
            </ComboboxEmpty>
            <ComboboxList>
              {(item: ModelProviderDto) => (
                <ComboboxItem
                  key={item.id}
                  value={item}
                  className="pointer-coarse:min-h-11"
                >
                  <ProviderIcon provider={item.id} className="size-4" />
                  <span className="min-w-0 wrap-anywhere">{item.name}</span>
                </ComboboxItem>
              )}
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
      </Field>
      {provider && (
        <ModelPicker
          key={provider.id}
          models={provider.models}
          value={model ?? null}
          disabled={pending}
          error={error}
          onChange={(item) => {
            setModelId(item.id);
            setLevel(defaultLevel(item, level));
            setFailure(null);
          }}
        />
      )}
      {model && (
        <Field>
          <FieldLabel htmlFor={ids.level}>
            <Trans>Thinking</Trans>
          </FieldLabel>
          <Select
            items={levelItems}
            value={
              levelItems.some((item) => item.value === level) ? level : null
            }
            disabled={pending}
            onValueChange={(value) => {
              if (value !== null) {
                setLevel(value);
                setFailure(null);
              }
            }}
          >
            <SelectTrigger id={ids.level} aria-describedby={ids.help}>
              <SelectValue placeholder={t`Choose a thinking level`} />
            </SelectTrigger>
            <SelectContent>
              {levelItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldHelp id={ids.help}>
            {model.thinkingLevels.every((value) => value === "off") ? (
              <Trans>This model does not support thinking.</Trans>
            ) : (
              <Trans>Higher levels think longer and use more tokens.</Trans>
            )}
          </FieldHelp>
        </Field>
      )}
      {primary && canClear && (
        <p id={ids.clear} className="text-sm text-muted-foreground">
          {tier === "assistant" ? (
            <Trans>
              “Same as Medium” removes the assistant’s own model, thinking and
              fallback.
            </Trans>
          ) : (
            <Trans>
              “Same as Medium” replaces the model, thinking and fallback of{" "}
              {name}.
            </Trans>
          )}
        </p>
      )}
      {tier === "medium" && followers.length > 0 && (
        <p className="text-sm text-muted-foreground">
          <Trans>Also changes {affected}.</Trans>
        </p>
      )}
      <StatusMessage ref={errorRef} tone="error">
        {failure}
      </StatusMessage>
    </SettingsDialog>
  );
}
