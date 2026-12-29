import { Trans, useLingui } from "@lingui/react/macro";

import type {
  AgentSelection,
  ModelProviderDto,
  ModelSettingsDto,
  ModelTier,
  SelectionIssue,
  SelectionStatusDto,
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

export function isBlocked(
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

export type BlockedOutcome = "fallback" | "noFallback" | "fallbackUnusable";

export function blockedOutcome(
  settings: ModelSettingsDto,
  fallback: AgentSelection | null,
): BlockedOutcome {
  if (fallback === null) return "noFallback";
  return isUsable(settings, fallback) ? "fallback" : "fallbackUnusable";
}

export function SelectionNote({
  id,
  status,
  provider,
  tier,
  outcome,
}: {
  id: string;
  status: SelectionStatusDto & { issue: SelectionIssue };
  provider: ModelProviderDto | undefined;
  tier: ModelTier;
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
          {tier === "medium" ? (
            <Trans>
              Medium and the assistant cannot be used until you choose again.
            </Trans>
          ) : (
            <Trans>{user} cannot be used until you choose again.</Trans>
          )}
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

export function FollowerNote({
  id,
  tier,
  outcome,
}: {
  id: string;
  tier: Exclude<ModelTier, "medium">;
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
