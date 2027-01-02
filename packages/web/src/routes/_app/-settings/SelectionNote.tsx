import { Trans, useLingui } from "@lingui/react/macro";

import {
  isCustomEndpointId,
  type TierSlotRole,
  type AgentSelection,
  type ModelProviderDto,
  type ModelSettingsDto,
  type ModelChoice,
  type SelectionIssue,
  type SelectionStatusDto,
} from "@/definitions/models.defn";

import { IconNote } from "./IconNote";
import { thinkingLabels, tierLabels } from "./modelLabels";

export function selectionStatus(
  settings: ModelSettingsDto,
  selection: AgentSelection | null,
): SelectionStatusDto | undefined {
  if (selection === null) return undefined;
  return settings.selections.find(
    (item) =>
      item.selection.provider === selection.provider &&
      item.selection.modelId === selection.modelId &&
      item.selection.thinkingLevel === selection.thinkingLevel,
  );
}

function isBlocked(
  settings: ModelSettingsDto,
  selection: AgentSelection | null,
): boolean {
  return selectionStatus(settings, selection)?.issue?.state === "blocked";
}

export function isUsable(
  settings: ModelSettingsDto,
  selection: AgentSelection | null,
): boolean {
  if (selection === null) return false;
  const provider = settings.providers.find(
    (item) => item.id === selection.provider,
  );
  return (
    provider !== undefined &&
    provider.status !== "none" &&
    selectionStatus(settings, selection)?.available === true &&
    !isBlocked(settings, selection)
  );
}

type BlockedOutcome = "fallback" | "noFallback" | "fallbackUnusable";

function blockedOutcome(
  settings: ModelSettingsDto,
  fallback: AgentSelection | null,
): BlockedOutcome {
  if (fallback === null) return "noFallback";
  return isUsable(settings, fallback) ? "fallback" : "fallbackUnusable";
}

function SelectionNote({
  id,
  status,
  provider,
  tier,
  outcome,
}: {
  id: string;
  status: SelectionStatusDto & { issue: SelectionIssue };
  provider: ModelProviderDto | undefined;
  tier: ModelChoice;
  outcome: BlockedOutcome | null;
}) {
  const { t } = useLingui();
  const { selection, modelName, issue } = status;
  const level = t(thinkingLabels[selection.thinkingLevel]);
  const user = t(tierLabels[tier]);
  if (issue.state === "kept") {
    const name =
      selection.provider === "claude-code"
        ? "Claude"
        : (provider?.name ?? selection.provider);
    return (
      <IconNote id={id} tone="warning">
        <KeptText
          issue={issue}
          provider={name}
          model={modelName}
          level={level}
        />
      </IconNote>
    );
  }
  switch (outcome) {
    case null:
      return (
        <IconNote id={id} tone="warning">
          <BlockedChoice issue={issue} level={level} />
        </IconNote>
      );
    case "fallback":
      return (
        <IconNote id={id} tone="warning">
          <BlockedChoice issue={issue} level={level} />{" "}
          <Trans>{user} uses its fallback.</Trans>
        </IconNote>
      );
    case "noFallback":
      return (
        <IconNote id={id} tone="error">
          <BlockedReason issue={issue} level={level} />{" "}
          <Trans>
            {user} has no fallback, so it cannot be used until you choose again.
          </Trans>
        </IconNote>
      );
    case "fallbackUnusable":
      return (
        <IconNote id={id} tone="error">
          <BlockedTwice issue={issue} level={level} user={user} />{" "}
          <Trans>{user} cannot be used until you choose again.</Trans>
        </IconNote>
      );
  }
}

function KeptText({
  issue,
  provider,
  model,
  level,
}: {
  issue: Extract<SelectionIssue, { state: "kept" }>;
  provider: string;
  model: string;
  level: string;
}) {
  return issue.reason === "unlisted" ? (
    <Trans>
      {provider} no longer lists {model}. Your choice is kept, but it may stop
      working.
    </Trans>
  ) : (
    <Trans>
      {provider} no longer offers {level} thinking for this model. Your choice
      is kept, but it may stop working.
    </Trans>
  );
}

type BlockedIssue = Extract<SelectionIssue, { state: "blocked" }>;

function BlockedChoice({
  issue,
  level,
}: {
  issue: BlockedIssue;
  level: string;
}) {
  switch (issue.reason) {
    case "aliasMoved": {
      const { alias, newModel } = issue;
      return (
        <Trans>
          Claude’s “{alias}” now means {newModel}, so this choice is blocked.
        </Trans>
      );
    }
    case "aliasUnlisted": {
      const { alias } = issue;
      return (
        <Trans>
          Claude no longer lists “{alias}”, so this choice is blocked.
        </Trans>
      );
    }
    case "levelRemoved":
      return (
        <Trans>
          Claude no longer offers {level} thinking for this model, so this
          choice is blocked.
        </Trans>
      );
  }
}

function BlockedReason({
  issue,
  level,
}: {
  issue: BlockedIssue;
  level: string;
}) {
  switch (issue.reason) {
    case "aliasMoved": {
      const { alias, newModel } = issue;
      return (
        <Trans>
          Claude’s “{alias}” now means {newModel}.
        </Trans>
      );
    }
    case "aliasUnlisted": {
      const { alias } = issue;
      return <Trans>Claude no longer lists “{alias}”.</Trans>;
    }
    case "levelRemoved":
      return (
        <Trans>Claude no longer offers {level} thinking for this model.</Trans>
      );
  }
}

function BlockedTwice({
  issue,
  level,
  user,
}: {
  issue: BlockedIssue;
  level: string;
  user: string;
}) {
  switch (issue.reason) {
    case "aliasMoved": {
      const { alias, newModel } = issue;
      return (
        <Trans>
          Claude’s “{alias}” now means {newModel}, and the fallback of {user} is
          not available either.
        </Trans>
      );
    }
    case "aliasUnlisted": {
      const { alias } = issue;
      return (
        <Trans>
          Claude no longer lists “{alias}”, and the fallback of {user} is not
          available either.
        </Trans>
      );
    }
    case "levelRemoved":
      return (
        <Trans>
          Claude no longer offers {level} thinking for this model, and the
          fallback of {user} is not available either.
        </Trans>
      );
  }
}

function FollowerNote({
  id,
  tier,
  outcome,
}: {
  id: string;
  tier: Exclude<ModelChoice, "medium">;
  outcome: BlockedOutcome;
}) {
  const { t } = useLingui();
  const name = t(tierLabels[tier]);
  return outcome === "fallback" ? (
    <IconNote id={id} tone="warning">
      <Trans>{name} uses Medium’s fallback too.</Trans>
    </IconNote>
  ) : (
    <IconNote id={id} tone="error">
      <Trans>{name} uses Medium’s model, so it cannot be used either.</Trans>
    </IconNote>
  );
}

export function useChoiceNote(
  settings: ModelSettingsDto,
  tier: ModelChoice,
  role: TierSlotRole,
  id: string,
) {
  const { t, i18n } = useLingui();
  const own = settings.tiers[tier];
  const slot = own ?? settings.tiers.medium;
  const primary = role === "primary";
  const selection = slot?.[role] ?? null;
  const name = t(tierLabels[tier]);
  if (selection === null) {
    if (!primary) return null;
    if (tier === "assistant")
      return (
        <IconNote id={id} tone="error">
          <Trans>
            The assistant cannot answer until you choose a model for Medium or
            for the assistant.
          </Trans>
        </IconNote>
      );
    if (tier === "medium")
      return (
        <IconNote id={id} tone="error">
          <Trans>Choose a primary model for Medium so agents can work.</Trans>
        </IconNote>
      );
    return null;
  }
  const status = selectionStatus(settings, selection);
  const provider = settings.providers.find((p) => p.id === selection.provider);
  const backup = slot?.fallback ?? null;
  const outcome = primary ? blockedOutcome(settings, backup) : null;
  const model = status?.modelName ?? selection.modelId;
  const fallback =
    selectionStatus(settings, backup)?.modelName ?? backup?.modelId;
  const active = primary
    ? settings.fallbackActive.find((item) => item.tier === tier)
    : undefined;
  if (active && outcome === "fallback") {
    const until = new Intl.DateTimeFormat(i18n.locale, {
      timeStyle: "short",
    }).format(new Date(active.until));
    const error = active.error;
    return (
      <IconNote id={id} tone="warning">
        <Trans>
          {model} failed ({error}).
        </Trans>{" "}
        {tier === "assistant" && own === null ? (
          <Trans>
            The assistant uses Medium’s fallback, {fallback}, until {until}.
          </Trans>
        ) : (
          <Trans>
            {name} uses its fallback, {fallback}, until {until}.
          </Trans>
        )}
      </IconNote>
    );
  }
  if (status?.issue && provider?.status !== "none") {
    if (own === null && tier !== "medium")
      return status.issue.state === "blocked" && outcome !== null ? (
        <FollowerNote id={id} tier={tier} outcome={outcome} />
      ) : null;
    return (
      <SelectionNote
        id={id}
        status={{ ...status, issue: status.issue }}
        provider={provider}
        tier={tier}
        outcome={outcome}
      />
    );
  }
  if (isUsable(settings, selection)) return null;
  const providerName = provider?.name;
  const problem =
    provider?.status === "none"
      ? t`${providerName} is not set up.`
      : t`The model is not available. Choose another model.`;
  if (!primary)
    return own === null ? null : (
      <IconNote id={id} tone="warning">
        <Trans>Fallback: {problem}</Trans>
      </IconNote>
    );
  const canAnswer =
    outcome === "fallback" && !isCustomEndpointId(selection.provider);
  if (tier === "assistant")
    return (
      <IconNote id={id} tone={canAnswer ? "warning" : "error"}>
        {problem}{" "}
        {canAnswer ? (
          <Trans>The assistant can use {fallback} instead.</Trans>
        ) : (
          <Trans>The assistant cannot answer.</Trans>
        )}
      </IconNote>
    );
  if (own === null && tier !== "medium" && outcome)
    return (
      <FollowerNote
        id={id}
        tier={tier}
        outcome={canAnswer ? "fallback" : "fallbackUnusable"}
      />
    );
  return (
    <IconNote id={id} tone={canAnswer ? "warning" : "error"}>
      {problem}
      {canAnswer && (
        <>
          {" "}
          <Trans>
            {name} can use {fallback} instead.
          </Trans>
        </>
      )}
    </IconNote>
  );
}
