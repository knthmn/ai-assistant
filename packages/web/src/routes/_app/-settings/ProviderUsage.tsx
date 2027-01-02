import { Trans, useLingui } from "@lingui/react/macro";
import { CircleAlertIcon, TriangleAlertIcon } from "lucide-react";

import { Detail } from "@/components/layout/item";
import {
  ModelChoice,
  type ModelProviderDto,
  type ModelSettingsDto,
} from "@/definitions/models.defn";

import { tierLabels } from "./modelLabels";
import { isUsable } from "./SelectionNote";

type UsageProps = { settings: ModelSettingsDto; provider: ModelProviderDto };

function useChoices({ settings, provider }: UsageProps) {
  const { t, i18n } = useLingui();
  const primaries: string[] = [];
  const backups: string[] = [];
  const interrupted: string[] = [];
  const switching: string[] = [];
  for (const tier of ModelChoice.options) {
    const slot = settings.tiers[tier] ?? settings.tiers.medium;
    const name = t(tierLabels[tier]);
    if (slot?.primary.provider === provider.id) {
      primaries.push(name);
      if (
        provider.endpoint === null &&
        slot.fallback?.provider !== provider.id &&
        isUsable(settings, slot.fallback)
      )
        switching.push(name);
      else interrupted.push(name);
    }
    if (slot?.fallback?.provider === provider.id) backups.push(name);
  }
  const list = new Intl.ListFormat(i18n.locale);
  return {
    primary: list.format(primaries),
    backup: list.format(backups),
    stopped: list.format(interrupted),
    changed: list.format(switching),
  };
}

export function ProviderUsage(props: UsageProps) {
  const { primary, backup } = useChoices(props);
  return (
    <Detail label={<Trans>Used for</Trans>}>
      {primary && backup ? (
        <Trans>
          {primary}, and the fallback of {backup}
        </Trans>
      ) : backup ? (
        <Trans>Fallback of {backup}</Trans>
      ) : (
        primary || <Trans>Nothing</Trans>
      )}
    </Detail>
  );
}

export function DeleteProviderNote(props: UsageProps) {
  const { changed, stopped, backup } = useChoices(props);
  return (
    <span className="flex flex-col gap-3 text-start text-foreground">
      {props.provider.endpoint !== null ? (
        <Trans>The endpoint, its models and its saved key are removed.</Trans>
      ) : props.provider.status === "apiKey" ? (
        <Trans>Its saved key is removed.</Trans>
      ) : (
        <Trans>Its saved sign-in is removed.</Trans>
      )}
      {changed && (
        <span className="flex items-start gap-1.5 text-warning-foreground">
          <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          <Trans>Fallback models will take over for {changed}.</Trans>
        </span>
      )}
      {stopped && (
        <span className="flex items-start gap-1.5 text-destructive">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          <Trans>{stopped} cannot work until you choose another model.</Trans>
        </span>
      )}
      {backup && (
        <span className="flex items-start gap-1.5 text-warning-foreground">
          <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          <Trans>Fallbacks will be unavailable for {backup}.</Trans>
        </span>
      )}
    </span>
  );
}
