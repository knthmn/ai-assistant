import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { ChevronDownIcon, EllipsisIcon, PlusIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { LoadState, StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import {
  ModelChoice,
  type ModelProviderDto,
  type ModelSettingsDto,
  type TierSlotRole,
} from "@/definitions/models.defn";
import { useModelSettings } from "@/lib/modelSettings";

import { CatalogResult, RefreshModels } from "./ModelCatalog";
import { ModelChoiceDialog, type SlotTarget } from "./ModelChoiceDialog";
import { thinkingLabels, tierLabels } from "./modelLabels";
import { ProviderDialog, type ProviderDialogTarget } from "./ProviderDialog";
import { ProviderIcon } from "./ProviderIcon";
import { useChoiceNote, selectionStatus } from "./SelectionNote";
import { SettingsList, SettingsSection } from "./SettingsList";

export function ModelSettingsSection() {
  const { t } = useLingui();
  const { query, now } = useModelSettings();
  const reconnectFocus = useRef<HTMLButtonElement | null>(null);
  const [providerTarget, setProviderTarget] =
    useState<ProviderDialogTarget | null>(null);
  const [target, setTarget] = useState<SlotTarget | null>(null);
  const [saved, setSaved] = useState(false);
  const settings = query.data;
  if (settings === undefined)
    return (
      <LoadState
        failed={query.isError && !query.isFetching}
        onRetry={() => void query.refetch()}
        loading={<Trans>Loading model settings…</Trans>}
        error={<Trans>Could not load model settings. Try again.</Trans>}
      />
    );
  const configured = settings.providers.filter(
    (provider) => provider.status !== "none",
  );
  const hasModels =
    configured.length > 0 ||
    ModelChoice.options.some((tier) => settings.tiers[tier] !== null);
  return (
    <>
      {hasModels && (
        <SettingsSection
          title={<Trans>Models for the assistant and agents</Trans>}
        >
          <p className="pb-3 text-sm text-muted-foreground">
            <Trans>
              When a model fails, its fallback is used for 10 minutes.
            </Trans>
          </p>
          <div
            aria-hidden
            className={cn(
              "hidden pb-1.5 text-sm text-muted-foreground",
              columns,
            )}
          >
            <span />
            <span>
              <Trans>Model</Trans>
            </span>
            <span>
              <Trans>Fallback</Trans>
            </span>
          </div>
          <ul className="divide-y border-y">
            {ModelChoice.options.map((tier) => (
              <ChoiceRow
                key={tier}
                settings={settings}
                tier={tier}
                reconnect={(provider, button) => {
                  reconnectFocus.current = button;
                  setProviderTarget({ mode: "edit", provider: provider.id });
                }}
                edit={(role) => {
                  setSaved(false);
                  setTarget({ tier, role });
                }}
              />
            ))}
          </ul>
          <StatusMessage>
            {saved ? <Trans>Model saved.</Trans> : null}
          </StatusMessage>
        </SettingsSection>
      )}
      <SettingsSection
        title={<Trans>Providers</Trans>}
        extra={
          <div className="flex flex-wrap items-center gap-2">
            {configured.some((provider) => provider.catalog !== null) && (
              <RefreshModels settings={settings} now={now} />
            )}
            <Button
              type="button"
              variant="outline"
              className="pointer-coarse:h-11"
              aria-label={t`Add provider`}
              onClick={() => {
                reconnectFocus.current = null;
                setProviderTarget({ mode: "add" });
              }}
            >
              <PlusIcon aria-hidden />
              <span className="sm:hidden">
                <Trans>Add</Trans>
              </span>
              <span className="hidden sm:inline">
                <Trans>Add provider</Trans>
              </span>
            </Button>
          </div>
        }
      >
        {configured.length === 0 ? (
          <div className="text-sm text-muted-foreground">
            <p>
              <Trans>No providers yet.</Trans>
            </p>
            <p>
              <Trans>Add a provider to choose its models.</Trans>
            </p>
          </div>
        ) : (
          <SettingsList
            items={configured}
            find={t`Find a provider`}
            text={(provider) =>
              [
                provider.name,
                ...providerDetails(provider, settings).map((detail) =>
                  t(detail),
                ),
                provider.endpoint?.baseUrl,
              ].join(" ")
            }
            filter={{
              label: t`With problems`,
              matches: (provider) =>
                provider.catalog?.failure != null ||
                settings.selections.some(
                  (s) =>
                    s.selection.provider === provider.id &&
                    (!s.available || s.issue !== null),
                ),
            }}
          >
            {(provider) => (
              <li key={provider.id}>
                <ProviderBar
                  provider={provider}
                  settings={settings}
                  now={now}
                  onEdit={() => {
                    reconnectFocus.current = null;
                    setProviderTarget({ mode: "edit", provider: provider.id });
                  }}
                />
              </li>
            )}
          </SettingsList>
        )}
      </SettingsSection>
      <ProviderDialog
        target={providerTarget}
        finalFocus={() => reconnectFocus.current ?? true}
        settings={settings}
        now={now}
        onClose={() => {
          setProviderTarget(null);
        }}
      />
      {target && (
        <ModelChoiceDialog
          target={target}
          settings={settings}
          onDone={(done) => {
            setTarget(null);
            setSaved(done);
          }}
        />
      )}
    </>
  );
}
function ProviderBar({
  provider,
  settings,
  now,
  onEdit,
}: {
  provider: ModelProviderDto;
  settings: ModelSettingsDto;
  now: number;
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
    <div className="flex items-start gap-3 py-3">
      <ProviderIcon provider={provider.id} className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-col sm:flex-row sm:items-baseline sm:gap-2.5">
          <button
            type="button"
            title={name}
            onClick={onEdit}
            className="min-w-0 truncate text-start font-medium hover:underline"
          >
            {name}
          </button>
          <span
            className="min-w-0 truncate text-sm text-muted-foreground sm:flex-1"
            title={details.join(", ")}
          >
            {details.join(", ")}
          </span>
        </div>
        <CatalogResult
          provider={provider}
          settings={settings}
          now={now}
          onSignIn={onEdit}
        />
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-adaptive"
        className="-my-1 -me-1.5 text-muted-foreground"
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
          : provider.id === "claude-code"
            ? msg`Claude plan`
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

const columns =
  "md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,1.15fr)] md:gap-x-4";
const tierHelp: Record<ModelChoice, MessageDescriptor> = {
  assistant: msg`Your chats`,
  small: msg`Repetitive work`,
  medium: msg`Agents doing normal work`,
  large: msg`Debugging, important decisions and second opinions`,
};

function ChoiceRow({
  tier,
  settings,
  edit,
  reconnect,
}: {
  tier: ModelChoice;
  settings: ModelSettingsDto;
  edit: (role: TierSlotRole) => void;
  reconnect: (
    provider: ModelProviderDto,
    button: HTMLButtonElement | null,
  ) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const primaryButton = useRef<HTMLButtonElement>(null);
  const slot = settings.tiers[tier];
  const name = t(tierLabels[tier]);
  const effective =
    slot ?? (tier === "assistant" ? settings.tiers.medium : null);
  const missing = settings.providers.filter(
    (provider) =>
      provider.status === "none" &&
      (provider.id === effective?.primary.provider ||
        provider.id === slot?.fallback?.provider),
  );
  const primary = useChoiceNote(settings, tier, "primary", `${id}-primary`);
  const fallback = useChoiceNote(settings, tier, "fallback", `${id}-fallback`);
  return (
    <li className="flex flex-col gap-2 py-3.5">
      <div className={cn("flex flex-col gap-2 md:items-center", columns)}>
        <div className="flex min-w-0 flex-col">
          <h3 className="font-medium">{name}</h3>
          <span className="text-sm text-muted-foreground">
            {t(tierHelp[tier])}
          </span>
        </div>
        {(["primary", "fallback"] as const).map((role) => {
          const disabled = slot === null && role === "fallback";
          const selection = (slot ?? settings.tiers.medium)?.[role] ?? null;
          const inherited = slot === null && tier !== "medium";
          const model =
            selection &&
            (selectionStatus(settings, selection)?.modelName ??
              selection.modelId);
          const level = selection && t(thinkingLabels[selection.thinkingLevel]);
          const value = selection === null ? null : t`${model} · ${level}`;
          const empty = inherited
            ? t`Same as Medium`
            : role === "primary"
              ? t`Choose a model`
              : t`None`;
          const summary =
            inherited && value ? t`${empty}, ${value}` : (value ?? empty);
          const label =
            role === "primary"
              ? t`${name} Primary ${summary}`
              : t`${name} Fallback ${summary}`;
          return (
            <div key={role} className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden
                className="w-16 shrink-0 text-sm text-muted-foreground md:hidden"
              >
                {role === "primary" ? (
                  <Trans>Model</Trans>
                ) : (
                  <Trans>Fallback</Trans>
                )}
              </span>
              <button
                ref={role === "primary" ? primaryButton : undefined}
                type="button"
                aria-label={label}
                aria-describedby={
                  (role === "primary" ? primary : fallback)
                    ? `${id}-${role}`
                    : undefined
                }
                disabled={disabled}
                onClick={() => {
                  edit(role);
                }}
                className="flex h-11 w-full min-w-0 items-center gap-2 rounded-md border border-input bg-background px-2.5 text-start text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 enabled:hover:bg-muted disabled:border-border md:pointer-fine:h-9"
              >
                {selection && !inherited ? (
                  <>
                    <ProviderIcon
                      provider={selection.provider}
                      className="size-4"
                    />
                    <span
                      className="min-w-0 truncate"
                      title={model ?? undefined}
                    >
                      {model}
                    </span>
                    <span className="shrink-0 text-muted-foreground">
                      {level}
                    </span>
                  </>
                ) : (
                  <span className="flex min-w-0 items-baseline gap-2 text-muted-foreground">
                    <span className="shrink-0">{empty}</span>
                    {value && (
                      <span className="truncate text-xs" title={value}>
                        {model} {level}
                      </span>
                    )}
                  </span>
                )}
                {!disabled && (
                  <ChevronDownIcon
                    aria-hidden
                    className="ms-auto size-4 shrink-0 text-muted-foreground"
                  />
                )}
              </button>
            </div>
          );
        })}
      </div>
      {primary}
      {fallback}
      {missing.map((provider) => {
        const providerName = provider.name;
        return (
          <Button
            key={provider.id}
            variant="outline"
            className="max-w-full self-start pointer-coarse:h-11"
            onClick={() => {
              reconnect(provider, primaryButton.current);
            }}
          >
            {provider.signIn && !provider.acceptsApiKey ? (
              <Trans>Sign in to {providerName}</Trans>
            ) : (
              <Trans>Set up {providerName}</Trans>
            )}
          </Button>
        );
      })}
    </li>
  );
}
