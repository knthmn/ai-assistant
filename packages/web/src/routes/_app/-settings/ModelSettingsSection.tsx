import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { cn } from "cn";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { itemCardClass } from "@/components/layout/item";
import { PageSection } from "@/components/layout/section";
import { LoadState, StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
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
  TierSlotSetInput,
  ThinkingLevel,
  TierSlotRole,
} from "@/definitions/models.defn";
import { ModelTier } from "@/definitions/models.defn";
import { useModelSettings, useModelSettingsUpdate } from "@/lib/modelSettings";
import { client } from "@/lib/orpc";

import { CatalogResult, RefreshModels } from "./ModelCatalog";
import { thinkingLabels, tierLabels } from "./modelLabels";
import { ModelPicker } from "./ModelPicker";
import { ProviderDialog, type ProviderDialogTarget } from "./ProviderDialog";
import { ProviderIcon } from "./ProviderIcon";
import { ProviderSelect } from "./ProviderSelect";
import {
  type BlockedOutcome,
  blockedOutcome,
  FollowerNote,
  isBlocked,
  SelectionNote,
  selectionStatus,
} from "./SelectionNote";
import { WarningNote } from "./SettingsWarning";

export function ModelSettingsSection() {
  const { query: settings, now } = useModelSettings();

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
      <ProvidersSection settings={settings.data} now={now} />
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

function ProvidersSection({
  settings,
  now,
}: {
  settings: ModelSettingsDto;
  now: number;
}) {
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
                now={now}
                onEdit={() => {
                  setTarget({ mode: "edit", provider: provider.id });
                }}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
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
        {configured.some((provider) => provider.catalog !== null) ? (
          <RefreshModels settings={settings} now={now} />
        ) : null}
      </div>
      <ProviderDialog
        target={target}
        settings={settings}
        now={now}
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
  const model =
    provider?.models.find((item) => item.id === selection.modelId) ?? null;
  const offered =
    model?.thinkingLevels.includes(selection.thinkingLevel) !== false;
  return {
    provider: selection.provider,
    model,
    level: offered ? selection.thinkingLevel : null,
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

const tierHelp: Record<ModelTier, MessageDescriptor> = {
  small: msg`Agents for bulk or mechanical work.`,
  medium: msg`The assistant, and agents for normal work.`,
  large: msg`Agents for debugging, decisions with consequences or a second opinion.`,
};

const slotTitles: Record<ModelTier, Record<TierSlotRole, MessageDescriptor>> = {
  small: {
    primary: msg`Primary model of the small tier`,
    fallback: msg`Fallback model of the small tier`,
  },
  medium: {
    primary: msg`Primary model of the medium tier`,
    fallback: msg`Fallback model of the medium tier`,
  },
  large: {
    primary: msg`Primary model of the large tier`,
    fallback: msg`Fallback model of the large tier`,
  },
};

type SlotTarget = { tier: ModelTier; role: TierSlotRole };

function FallbackNotice({
  tier,
  error,
  until,
}: {
  tier: ModelTier;
  error: string;
  until: string;
}) {
  switch (tier) {
    case "small":
      return (
        <Trans>
          The small primary model failed ({error}). The small tier uses its
          fallback model until {until}.
        </Trans>
      );
    case "medium":
      return (
        <Trans>
          The medium primary model failed ({error}). The medium tier uses its
          fallback model until {until}.
        </Trans>
      );
    case "large":
      return (
        <Trans>
          The large primary model failed ({error}). The large tier uses its
          fallback model until {until}.
        </Trans>
      );
  }
}

function ModelsSection({ settings }: { settings: ModelSettingsDto }) {
  const { i18n } = useLingui();
  const warningId = useId();
  const [target, setTarget] = useState<SlotTarget | null>(null);
  const [saved, setSaved] = useState(false);

  const configured = settings.providers.filter(isConfigured);
  const medium = settings.tiers.medium;
  const blocked = isBlocked(settings, medium?.primary ?? null);
  const warning =
    settings.ready || blocked ? null : medium === null ? (
      <Trans>
        Choose a primary model for the medium tier. The assistant does not
        answer until one is set.
      </Trans>
    ) : slotProblem(medium.primary, settings) === "model" ? (
      <Trans>
        The medium primary model is not available. Choose another model.
      </Trans>
    ) : (
      <Trans>
        The provider of the medium primary model is not set up. Add it under
        Model providers.
      </Trans>
    );
  const time = new Intl.DateTimeFormat(i18n.locale, { timeStyle: "short" });

  return (
    <PageSection
      title={<Trans>Models</Trans>}
      description={
        <Trans>
          The assistant uses the medium tier and chooses a tier for each agent.
          A small or large tier without a model uses the medium models. When the
          primary model of a tier fails, the tier uses its fallback model for 10
          minutes before it tries the primary again. A conversation that is too
          long for the model does not switch.
        </Trans>
      }
    >
      {settings.fallbackActive.map((active) => (
        <WarningNote key={active.tier}>
          <FallbackNotice
            tier={active.tier}
            error={active.error}
            until={time.format(new Date(active.until))}
          />
        </WarningNote>
      ))}
      {configured.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>Add a provider to choose its models.</Trans>
        </p>
      ) : (
        <>
          {warning === null ? null : (
            <WarningNote id={warningId}>{warning}</WarningNote>
          )}
          <ul className="flex flex-col gap-2">
            {ModelTier.options.map((tier) => (
              <li key={tier}>
                <TierCard
                  tier={tier}
                  settings={settings}
                  warningId={
                    tier === "medium" && warning !== null
                      ? warningId
                      : undefined
                  }
                  onEdit={(role) => {
                    setSaved(false);
                    setTarget({ tier, role });
                  }}
                />
              </li>
            ))}
          </ul>
          <StatusMessage>
            {saved ? <Trans>Model saved.</Trans> : null}
          </StatusMessage>
        </>
      )}
      <TierSlotDialog
        target={target}
        settings={settings}
        onClose={(done) => {
          setTarget(null);
          if (done) setSaved(true);
        }}
      />
    </PageSection>
  );
}

function slotProblem(
  selection: AgentSelection | null,
  settings: ModelSettingsDto,
): "provider" | "model" | null {
  if (selection === null) return null;
  const provider = settings.providers.find(
    (item) => item.id === selection.provider,
  );
  if (provider === undefined || !isConfigured(provider)) return "provider";
  return selectionStatus(settings, selection)?.available === true
    ? null
    : "model";
}

function TierCard({
  tier,
  settings,
  warningId,
  onEdit,
}: {
  tier: ModelTier;
  settings: ModelSettingsDto;
  warningId: string | undefined;
  onEdit: (role: TierSlotRole) => void;
}) {
  const { t } = useLingui();
  const titleId = useId();
  const slot = settings.tiers[tier];
  const inherited = tier === "medium" ? null : t`Same as medium`;
  const medium = settings.tiers.medium;
  const outcome = blockedOutcome(settings, (slot ?? medium)?.fallback ?? null);
  const follows = slot === null && isBlocked(settings, medium?.primary ?? null);

  return (
    <section
      aria-labelledby={titleId}
      className={cn(itemCardClass, "gap-3 px-4 py-3")}
    >
      <div className="flex flex-col">
        <h3 id={titleId} className="font-medium">
          {t(tierLabels[tier])}
        </h3>
        <p className="text-sm text-muted-foreground">{t(tierHelp[tier])}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <TierSlotButton
          label={<Trans>Primary</Trans>}
          titleId={titleId}
          selection={slot?.primary ?? null}
          empty={inherited ?? t`Choose a model`}
          settings={settings}
          warningId={warningId}
          tier={tier}
          outcome={outcome}
          followerNote={
            tier !== "medium" && follows
              ? (id) => <FollowerNote id={id} tier={tier} outcome={outcome} />
              : undefined
          }
          disabled={false}
          onClick={() => {
            onEdit("primary");
          }}
        />
        <TierSlotButton
          label={<Trans>Fallback</Trans>}
          titleId={titleId}
          selection={slot?.fallback ?? null}
          empty={slot === null ? (inherited ?? t`No fallback`) : t`No fallback`}
          settings={settings}
          warningId={undefined}
          tier={tier}
          outcome={null}
          followerNote={undefined}
          disabled={slot === null}
          onClick={() => {
            onEdit("fallback");
          }}
        />
      </div>
    </section>
  );
}

function TierSlotButton({
  label,
  titleId,
  selection,
  empty,
  settings,
  warningId,
  tier,
  outcome,
  followerNote,
  disabled,
  onClick,
}: {
  label: ReactNode;
  titleId: string;
  selection: AgentSelection | null;
  empty: string;
  settings: ModelSettingsDto;
  warningId: string | undefined;
  tier: ModelTier;
  outcome: BlockedOutcome | null;
  followerNote: ((id: string) => ReactNode) | undefined;
  disabled: boolean;
  onClick: () => void;
}) {
  const { t } = useLingui();
  const labelId = useId();
  const buttonId = useId();
  const noteId = useId();
  const provider =
    selection === null
      ? undefined
      : settings.providers.find((item) => item.id === selection.provider);
  const status = selectionStatus(settings, selection);
  const kind =
    warningId === undefined ? slotProblem(selection, settings) : null;
  const problem =
    kind === "provider"
      ? t`The provider is not set up. Add it under Model providers.`
      : kind === "model"
        ? t`The model is not available. Choose another model.`
        : null;
  const issue = problem === null ? (status?.issue ?? null) : null;
  const note =
    problem !== null ? (
      <FieldError id={noteId}>{problem}</FieldError>
    ) : status !== undefined && issue !== null ? (
      <SelectionNote
        id={noteId}
        status={{ ...status, issue }}
        provider={provider}
        tier={tier}
        outcome={outcome}
      />
    ) : (
      (followerNote?.(noteId) ?? null)
    );
  const describedBy = [warningId, note === null ? undefined : noteId]
    .filter((id) => id !== undefined)
    .join(" ");

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span id={labelId} className="text-sm font-medium">
        {label}
      </span>
      <Button
        id={buttonId}
        type="button"
        variant="outline"
        className="w-full justify-start"
        aria-labelledby={`${titleId} ${labelId} ${buttonId}`}
        aria-describedby={describedBy === "" ? undefined : describedBy}
        disabled={disabled}
        onClick={onClick}
      >
        {selection === null ? (
          <span className="truncate text-muted-foreground">{empty}</span>
        ) : (
          <>
            <ProviderIcon provider={selection.provider} />
            <span className="truncate">
              {status?.modelName ?? selection.modelId} ·{" "}
              {t(thinkingLabels[selection.thinkingLevel])}
            </span>
          </>
        )}
      </Button>
      {note}
    </div>
  );
}

function TierSlotDialog({
  target,
  settings,
  onClose,
}: {
  target: SlotTarget | null;
  settings: ModelSettingsDto;
  onClose: (saved: boolean) => void;
}) {
  const mutation = useMutation({
    mutationFn: (input: TierSlotSetInput) => client.models.setTierSlot(input),
  });

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) onClose(false);
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-5 overflow-y-auto sm:max-w-136"
      >
        {target === null ? null : (
          <TierSlotForm
            key={`${target.tier}:${target.role}`}
            target={target}
            settings={settings}
            pending={mutation.isPending}
            save={(input) => mutation.mutateAsync(input)}
            onDone={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function TierSlotForm({
  target,
  settings,
  pending,
  save,
  onDone,
}: {
  target: SlotTarget;
  settings: ModelSettingsDto;
  pending: boolean;
  save: (input: TierSlotSetInput) => Promise<ModelSettingsDto>;
  onDone: (saved: boolean) => void;
}) {
  const { t } = useLingui();
  const update = useModelSettingsUpdate();
  const failureRef = useRef<HTMLParagraphElement>(null);
  const clearNoteId = useId();
  const { tier, role } = target;
  const slot = settings.tiers[tier];
  const saved = (role === "primary" ? slot?.primary : slot?.fallback) ?? null;
  const other = (role === "primary" ? slot?.fallback : slot?.primary) ?? null;
  const [draft, setDraft] = useState(() => draftOf(saved, settings.providers));
  const [failure, setFailure] = useState<string | null>(null);

  const selection = selectionOf(draft);
  const sameModel =
    selection !== null &&
    other !== null &&
    selection.provider === other.provider &&
    selection.modelId === other.modelId;
  const canClear = saved !== null && !(tier === "medium" && role === "primary");
  const clearsFallback = role === "primary" && other !== null;

  function fail(message: string) {
    flushSync(() => {
      setFailure(message);
    });
    failureRef.current?.focus();
  }

  async function submit(next: AgentSelection | null) {
    if (pending) return;
    setFailure(null);
    try {
      update(await save({ tier, role, selection: next }));
      onDone(true);
    } catch {
      fail(t`Could not save the model. Try again.`);
    }
  }

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (selection === null) {
          fail(t`Choose a provider, a model and a thinking level.`);
        } else if (sameModel) {
          fail(
            role === "primary"
              ? t`Choose a primary model that differs from the fallback.`
              : t`Choose a fallback model that differs from the primary.`,
          );
        } else if (sameSelection(selection, saved)) {
          onDone(false);
        } else {
          void submit(selection);
        }
      }}
    >
      <DialogTitle>{t(slotTitles[tier][role])}</DialogTitle>
      <ModelSlot
        providers={settings.providers}
        savedProvider={saved?.provider ?? null}
        draft={draft}
        disabled={pending}
        onChange={(next) => {
          setDraft(next);
          setFailure(null);
        }}
      />
      <StatusMessage ref={failureRef} tone="error">
        {failure}
      </StatusMessage>
      {canClear && clearsFallback ? (
        <p id={clearNoteId} className="text-sm text-muted-foreground">
          <Trans>
            Using the medium models also removes the fallback model of this
            tier.
          </Trans>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {canClear ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            aria-describedby={clearsFallback ? clearNoteId : undefined}
            onClick={() => void submit(null)}
          >
            {role === "primary" ? (
              <Trans>Use the medium models</Trans>
            ) : (
              <Trans>Remove fallback</Trans>
            )}
          </Button>
        ) : null}
        <div className="ms-auto flex flex-wrap gap-2">
          <DialogClose
            disabled={pending}
            render={<Button type="button" variant="outline" />}
          >
            <Trans>Cancel</Trans>
          </DialogClose>
          <Button type="submit" isPending={pending}>
            <Trans>Save</Trans>
          </Button>
        </div>
      </div>
    </form>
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
  providers,
  savedProvider,
  draft,
  disabled,
  onChange,
}: {
  providers: ModelProviderDto[];
  savedProvider: ProviderRef | null;
  draft: SlotDraft;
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
    <div className="flex flex-col gap-4">
      <Field>
        <FieldLabel htmlFor={ids.provider}>
          <Trans>Provider</Trans>
        </FieldLabel>
        <ProviderSelect
          id={ids.provider}
          providers={choices}
          value={draft.provider}
          placeholder={t`Choose a provider`}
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
                <SelectValue
                  placeholder={
                    draft.model === null
                      ? t`Choose a model`
                      : t`Choose a thinking level`
                  }
                />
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
    </div>
  );
}
