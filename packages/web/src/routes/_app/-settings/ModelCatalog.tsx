import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { LoaderCircleIcon, RefreshCwIcon } from "lucide-react";
import { type ReactNode, useId } from "react";

import { Detail, DetailList, Disclosure } from "@/components/layout/item";
import { StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import type {
  CatalogNamesDto,
  ModelCatalogDto,
  ModelProviderDto,
  ModelSettingsDto,
} from "@/definitions/models.defn";
import { useModelSettingsUpdate } from "@/lib/modelSettings";
import { client } from "@/lib/orpc";

import { IconNote } from "./IconNote";
import { ProviderUsage } from "./ProviderUsage";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const SUMMARY_NAMES = 2;

function lastCheck(settings: ModelSettingsDto): string | null {
  return (
    settings.providers
      .filter((provider) => provider.status !== "none")
      .flatMap((provider) => provider.catalog?.checkedAt ?? [])
      .sort()
      .at(-1) ?? null
  );
}

function piLists(settings: ModelSettingsDto): ModelCatalogDto[] {
  return settings.providers.flatMap((provider) =>
    provider.status !== "none" && provider.catalog?.source === "pi"
      ? [provider.catalog]
      : [],
  );
}

function allUnsupported(settings: ModelSettingsDto): boolean {
  const lists = piLists(settings);
  return (
    lists.length > 1 &&
    lists.every((catalog) => catalog.failure?.type === "unsupported")
  );
}

function sharedCheck(settings: ModelSettingsDto, now: number): string | null {
  const [first, ...others] = piLists(settings).map(({ checkedAt }) =>
    checkedAt === null ? null : Math.floor(Date.parse(checkedAt) / MINUTE_MS),
  );
  return first !== undefined &&
    first !== null &&
    others.every((minute) => minute === first)
    ? new Date(Math.min(first * MINUTE_MS, now)).toISOString()
    : null;
}

export function RefreshModels({
  settings,
  now,
}: {
  settings: ModelSettingsDto;
  now: number;
}) {
  const update = useModelSettingsUpdate();
  const refresh = useMutation({
    mutationFn: () => client.models.refreshCatalog(),
    onSuccess: update,
  });
  const { running, checked, total } = settings.catalogRefresh;
  const checkedAt = lastCheck(settings);
  const unsupported = !running && allUnsupported(settings);
  const failed = settings.providers.filter(
    (provider) =>
      provider.status !== "none" && provider.catalog?.failure != null,
  ).length;

  return (
    <>
      <StatusMessage tone={refresh.isError || unsupported ? "error" : "muted"}>
        {refresh.isError ? (
          <Trans>Could not refresh the models.</Trans>
        ) : running ? (
          <Trans>
            {checked} of {total} checked
          </Trans>
        ) : unsupported ? (
          <SharedUnsupported checkedAt={sharedCheck(settings, now)} now={now} />
        ) : checkedAt === null ? (
          <Trans>Never checked</Trans>
        ) : (
          <CheckedAgo checkedAt={checkedAt} now={now} />
        )}
        {refresh.isError || running || failed === 0 ? null : (
          <span className="sr-only">
            {" "}
            <Plural
              value={failed}
              one="# provider could not be checked."
              other="# providers could not be checked."
            />
          </span>
        )}
      </StatusMessage>
      <Button
        type="button"
        variant="outline"
        className="pointer-coarse:h-11"
        isPending={running || refresh.isPending}
        onClick={() => {
          refresh.mutate();
        }}
      >
        {running || refresh.isPending ? null : <RefreshCwIcon aria-hidden />}
        <Trans>Refresh models</Trans>
      </Button>
    </>
  );
}

function SharedUnsupported({
  checkedAt,
  now,
}: {
  checkedAt: string | null;
  now: number;
}) {
  const checkTime = useCheckTime(now);
  const time = checkedAt === null ? null : checkTime(checkedAt);
  return (
    <>
      <Trans>
        This app version can no longer load the model list. Update the app.
      </Trans>
      {time === null ? null : (
        <>
          {" "}
          <Trans>Last checked {time}.</Trans>
        </>
      )}
    </>
  );
}

function CheckedAgo({ checkedAt, now }: { checkedAt: string; now: number }) {
  const { i18n } = useLingui();
  const date = new Date(checkedAt);
  const age = now - date.getTime();
  const minutes = Math.floor(age / MINUTE_MS);
  const hours = Math.floor(age / HOUR_MS);
  const days = Math.floor(age / DAY_MS);
  const exact = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);

  return (
    <time dateTime={checkedAt} title={exact}>
      {minutes < 1 ? (
        <Trans>Checked just now</Trans>
      ) : hours < 1 ? (
        <Trans>Checked {minutes} min ago</Trans>
      ) : days < 1 ? (
        <Trans>Checked {hours} h ago</Trans>
      ) : (
        <Trans>Checked {days} d ago</Trans>
      )}
    </time>
  );
}

function useCheckTime(now: number) {
  const { t, i18n } = useLingui();
  return (checkedAt: string) => {
    const date = new Date(checkedAt);
    const time = new Intl.DateTimeFormat(i18n.locale, {
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
    if (date.toDateString() === new Date(now).toDateString()) {
      return t`Today, ${time}`;
    }
    const day = new Intl.DateTimeFormat(i18n.locale, {
      day: "numeric",
      month: "short",
      ...(date.getFullYear() === new Date(now).getFullYear()
        ? {}
        : { year: "numeric" }),
    }).format(date);
    return `${day}, ${time}`;
  };
}

function NameSummary({ list }: { list: CatalogNamesDto }) {
  const names = list.names.slice(0, SUMMARY_NAMES).join(", ");
  const rest = list.count - SUMMARY_NAMES;
  return rest > 0 ? (
    <Trans>
      {names} and {rest} more
    </Trans>
  ) : (
    names
  );
}

export function CatalogResult({
  provider,
  settings,
  now,
  onSignIn,
}: {
  provider: ModelProviderDto;
  settings: ModelSettingsDto;
  now: number;
  onSignIn: () => void;
}) {
  const { catalog } = provider;
  if (catalog === null) {
    return lastCheck(settings) === null ? null : (
      <span className="text-sm text-muted-foreground">
        <Trans>You manage this model list</Trans>
      </span>
    );
  }
  if (catalog.checking) {
    return (
      <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <LoaderCircleIcon
          aria-hidden
          className="size-3.5 animate-spin motion-reduce:animate-none"
        />
        <Trans>Checking</Trans>
      </span>
    );
  }
  if (catalog.failure !== null) {
    if (catalog.source === "pi" && allUnsupported(settings)) return null;
    return (
      <IconNote tone="error">
        <FailureText catalog={catalog} now={now} />
        {catalog.failure.type === "signIn" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-1.5 flex"
            onClick={onSignIn}
          >
            <Trans>Sign in</Trans>
          </Button>
        ) : null}
      </IconNote>
    );
  }
  if (catalog.checkedAt === null) return null;
  return (
    <>
      <span className="text-sm break-words text-muted-foreground">
        <AddedText catalog={catalog} />
      </span>
      {catalog.skipped.count === 0 ? null : (
        <IconNote tone="warning">
          <Plural
            value={catalog.skipped.count}
            one="# model skipped because this app version cannot run it:"
            other="# models skipped because this app version cannot run them:"
          />{" "}
          <NameSummary list={catalog.skipped} />
        </IconNote>
      )}
    </>
  );
}

function AddedText({ catalog }: { catalog: ModelCatalogDto }) {
  const { added, empty } = catalog;
  const { count } = added;
  if (empty)
    return <Trans>The list was empty. Built-in models are shown.</Trans>;
  if (count === 0) return <Trans>No new models</Trans>;
  const names = <NameSummary list={added} />;
  return count > SUMMARY_NAMES ? (
    <Trans>
      {count} new: {names}
    </Trans>
  ) : (
    <Trans>New: {names}</Trans>
  );
}

function FailureText({
  catalog,
  now,
}: {
  catalog: ModelCatalogDto;
  now: number;
}) {
  const checkTime = useCheckTime(now);
  if (catalog.failure?.type === "signInChanged") {
    return <Trans>Claude sign-in changed. Refresh again.</Trans>;
  }
  const time = catalog.checkedAt === null ? null : checkTime(catalog.checkedAt);
  return (
    <>
      <FailureReason catalog={catalog} />
      {time === null ? null : (
        <>
          {" "}
          <Trans>Last checked {time}.</Trans>
        </>
      )}
    </>
  );
}

function FailureReason({ catalog }: { catalog: ModelCatalogDto }) {
  switch (catalog.failure?.type) {
    case "signIn":
      return <Trans>Claude is not signed in.</Trans>;
    case "missingCli":
      return <Trans>Claude Code is not installed on the server.</Trans>;
    case "unsupported":
      return catalog.source === "claude" ? (
        <Trans>This Claude Code version cannot list models.</Trans>
      ) : (
        <Trans>
          This app version can no longer load the model list. Update the app.
        </Trans>
      );
    default:
      return <Trans>Could not load the model list.</Trans>;
  }
}

export function CatalogDetails({
  settings,
  provider,
  catalog,
  claudeVersion,
  now,
}: {
  provider: ModelProviderDto;
  catalog: ModelCatalogDto;
  settings: ModelSettingsDto;
  claudeVersion: string | null;
  now: number;
}) {
  const titleId = useId();
  const checkTime = useCheckTime(now);
  const { added, skipped, incomplete, checkedAt, failure } = catalog;
  const time = checkedAt === null ? null : checkTime(checkedAt);

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <h3 id={titleId} className="text-sm font-semibold">
        <Trans>Models</Trans>
      </h3>
      <DetailList>
        <ProviderUsage settings={settings} provider={provider} />
        <Detail label={<Trans>Available</Trans>}>
          {failure !== null && checkedAt !== null ? (
            <Plural
              value={provider.models.length}
              one="# model from the last good check"
              other="# models from the last good check"
            />
          ) : (
            <Plural
              value={provider.models.length}
              one="# model"
              other="# models"
            />
          )}
        </Detail>
        <Detail label={<Trans>Last checked</Trans>}>
          {time === null ? (
            <Trans>Never</Trans>
          ) : failure === null && added.count === 0 ? (
            <Trans>{time}. No new models.</Trans>
          ) : (
            time
          )}
        </Detail>
        {catalog.source === "claude" && claudeVersion !== null ? (
          <Detail label={<Trans>Claude Code</Trans>}>
            <Trans>Version {claudeVersion}</Trans>
          </Detail>
        ) : null}
      </DetailList>
      <NameDisclosure
        list={added}
        summary={
          <Plural value={added.count} one="# new model" other="# new models" />
        }
      />
      <NameDisclosure
        list={skipped}
        summary={
          <Plural
            value={skipped.count}
            one="# model skipped"
            other="# models skipped"
          />
        }
        help={
          <Plural
            value={skipped.count}
            one="This app version cannot run it."
            other="This app version cannot run them."
          />
        }
      />
      <NameDisclosure
        list={incomplete}
        summary={
          <Plural
            value={incomplete.count}
            one="# model with incomplete details"
            other="# models with incomplete details"
          />
        }
        help={
          <Plural
            value={incomplete.count}
            one="You cannot choose it until its price and limits are known."
            other="You cannot choose them until their prices and limits are known."
          />
        }
      />
    </section>
  );
}

function NameDisclosure({
  list,
  summary,
  help,
}: {
  list: CatalogNamesDto;
  summary: ReactNode;
  help?: ReactNode;
}) {
  if (list.count === 0) return null;
  const rest = list.count - list.names.length;
  return (
    <Disclosure summary={summary}>
      {help === undefined ? null : (
        <p className="text-sm text-muted-foreground">{help}</p>
      )}
      <ul className="flex flex-col gap-1 text-sm">
        {list.names.map((name, index) => (
          <li key={`${index}:${name}`} className="break-words">
            {name}
          </li>
        ))}
        {rest > 0 ? (
          <li className="text-muted-foreground">
            <Trans>and {rest} more</Trans>
          </li>
        ) : null}
      </ul>
    </Disclosure>
  );
}
