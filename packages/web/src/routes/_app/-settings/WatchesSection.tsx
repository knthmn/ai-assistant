import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  EmptyState,
  LoadState,
  StatusMessage,
} from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import { textLinkClass } from "@/components/ui/text-link";
import type { WatchDto } from "@/definitions/watch.defn";
import { formatRelative } from "@/lib/formatRelative";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import { ProviderIcon } from "./connectionProviders";
import { Attention, Facts, Part, SettingsDialog } from "./SettingsDialog";
import {
  RowText,
  SettingsList,
  SettingsRow,
  SettingsSection,
} from "./SettingsList";
import { watchesQuery } from "./settingsQueries";
import {
  type Removal,
  RemovalStatus,
  useNow,
  useRemovalStatus,
} from "./settingsShared";

export function WatchesSection() {
  const { t } = useLingui();
  const query = useQuery(watchesQuery);
  const removal = useRemovalStatus();
  const now = useNow();
  return (
    <SettingsSection title={t`Watches`}>
      <RemovalStatus
        removal={removal.removal}
        statusRef={removal.ref}
        deleted={<Trans>Watch deleted.</Trans>}
        missing={<Trans>This watch was deleted in the meantime.</Trans>}
      />
      {query.data === undefined ? (
        <LoadState
          failed={query.isError}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
          loading={<Trans>Loading watches…</Trans>}
          error={<Trans>Could not load the watches. Try again.</Trans>}
        />
      ) : query.data.watches.length === 0 ? (
        <EmptyState>
          <Trans>
            There are no watches. Ask the assistant to act on certain new mail,
            such as invoices or booking changes.
          </Trans>
        </EmptyState>
      ) : (
        <SettingsList
          items={query.data.watches.toSorted(
            (a, b) => Number(b.problem !== null) - Number(a.problem !== null),
          )}
          find={t`Find a watch`}
          text={(watch) =>
            [
              watch.name,
              watch.connection.account,
              ...watch.filters.folders.map((folder) => folder.name),
              watch.instruction,
              ...watch.filters.from,
              ...watch.filters.to,
              ...watch.filters.subject,
            ].join(" ")
          }
          filter={{
            label: t`With problems`,
            matches: (watch) => watch.problem !== null,
          }}
        >
          {(watch) => (
            <WatchItem
              key={watch.id}
              watch={watch}
              now={now}
              onRemoved={removal.announce}
            />
          )}
        </SettingsList>
      )}
    </SettingsSection>
  );
}

function useSummary() {
  const { t, i18n } = useLingui();
  const list = new Intl.ListFormat(i18n.locale, { type: "disjunction" });
  const few = (values: string[]) => {
    if (values.length <= 2) return list.format(values);
    const shown = values.slice(0, 2).join(", ");
    const more = values.length - 2;
    return t`${shown} and ${more} more`;
  };
  return {
    all: (values: string[]) => list.format(values),
    quoted: (values: string[]) => list.format(values.map((v) => `"${v}"`)),
    summary({ from, to, subject, folders }: WatchDto["filters"]) {
      const sender = few(from);
      const recipient = few(to);
      const phrase = few(subject.map((value) => `"${value}"`));
      const active = folders.filter((folder) => !folder.missing);
      const shown = active.length ? active : folders;
      const selected =
        shown.length <= 3
          ? list.format(shown.map((folder) => folder.name))
          : few(
              shown
                .toSorted((a, b) => Number(!!b.kind) - Number(!!a.kind))
                .map((folder) => folder.name),
            );
      const parts = [
        from.length > 0 && t`from ${sender}`,
        to.length > 0 && t`to ${recipient}`,
        subject.length > 0 && t`subject has ${phrase}`,
      ].filter((part) => part !== false);
      return [selected, ...parts].join(", ");
    },
  };
}

function WatchItem({
  watch,
  now,
  onRemoved,
}: {
  watch: WatchDto;
  now: number;
  onRemoved: (removal: Removal) => void;
}) {
  const { t, i18n } = useLingui();
  const cache = useQueryClient();
  const format = useSummary();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const feedback = useRef<HTMLParagraphElement>(null);
  const { name, connection, filters, lastMatchAt } = watch;
  const active = filters.folders.filter((folder) => !folder.missing);
  const folders = active.length ? active : filters.folders;
  const icon = (
    <ProviderIcon
      provider={connection.provider}
      className="mt-0.5 size-5 shrink-0 self-start"
    />
  );
  const remove = useMutation({
    mutationFn: () => client.watch.delete({ id: watch.id }),
  });

  async function deleteWatch() {
    if (remove.isPending) return;
    setFailed(false);
    let removal: Removal = "deleted";
    try {
      await remove.mutateAsync();
    } catch (error) {
      if (!(error instanceof ORPCError && error.code === "WATCH_NOT_FOUND")) {
        flushSync(() => {
          setFailed(true);
        });
        feedback.current?.focus();
        return;
      }
      removal = "missing";
    }
    await cache.cancelQueries({ queryKey: watchesQuery.queryKey });
    flushSync(() => {
      setConfirming(false);
      setOpen(false);
    });
    cache.setQueryData(
      watchesQuery.queryKey,
      (list) =>
        list && {
          ...list,
          watches: list.watches.filter((item) => item.id !== watch.id),
        },
    );
    onRemoved(removal);
    void cache.invalidateQueries({ queryKey: watchesQuery.queryKey });
  }

  const confirm = () => {
    if (!remove.isPending) setConfirming(true);
  };
  const relative =
    lastMatchAt === null ? "" : formatRelative(lastMatchAt, now, i18n.locale);
  const lastMatch =
    lastMatchAt === null ? (
      <Trans>No matches yet</Trans>
    ) : (
      <time
        dateTime={lastMatchAt.toISOString()}
        title={new Intl.DateTimeFormat(i18n.locale, {
          dateStyle: "full",
          timeStyle: "short",
        }).format(lastMatchAt)}
      >
        <Trans>Last match {relative}</Trans>
      </time>
    );
  const failure = (
    <StatusMessage ref={feedback} tone="error">
      {failed ? <Trans>Could not delete the watch. Try again.</Trans> : null}
    </StatusMessage>
  );
  const problem = watch.problem && <WatchProblem watch={watch} />;
  return (
    <SettingsRow
      name={name}
      icon={icon}
      onOpen={() => {
        setOpen(true);
      }}
      action={watch.problem && <Fix watch={watch} className="max-sm:hidden" />}
      menuItems={[
        { label: t`Delete watch`, destructive: true, onClick: confirm },
      ]}
    >
      <RowText>{format.summary(filters)}</RowText>
      <span className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-muted-foreground">
        <span className="max-w-full truncate" title={connection.account}>
          {connection.account}
        </span>
        {lastMatch}
      </span>
      {problem}
      {watch.problem && (
        <Fix watch={watch} className="relative mt-1.5 self-start sm:hidden" />
      )}
      {!open && failure}
      {open && (
        <SettingsDialog
          title={name}
          icon={
            <ProviderIcon
              provider={connection.provider}
              className="size-5 shrink-0 self-center"
            />
          }
          busy={remove.isPending}
          onClose={() => {
            setOpen(false);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                className="-ms-2.5 me-auto text-destructive"
                isPending={remove.isPending}
                onClick={confirm}
              >
                <Trans>Delete watch</Trans>
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setOpen(false);
                }}
              >
                <Trans>Close</Trans>
              </Button>
            </>
          }
        >
          {problem && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              {problem}
              <Fix watch={watch} />
            </div>
          )}
          <Part title={t`Instruction for the assistant`}>
            <p className="text-sm whitespace-pre-wrap">{watch.instruction}</p>
          </Part>
          <Part title={t`New mail that matches`}>
            <Facts
              rows={[
                [
                  t`Account`,
                  <Link
                    key="account"
                    to="/settings/accounts"
                    className={textLinkClass}
                  >
                    {connection.account}
                  </Link>,
                ],
                [
                  !active.length && watch.problem !== "folder"
                    ? t`Deleted folders`
                    : folders.length === 1
                      ? t`Folder`
                      : t`Folders`,
                  <div key="folders">
                    {format.all(folders.map((folder) => folder.name))}
                    {active.some((folder) => folder.kind === "trash") && (
                      <p className="text-muted-foreground">
                        <Trans>Includes mail deleted after delivery.</Trans>
                      </p>
                    )}
                  </div>,
                ],
                ...row(
                  t`Deleted folders`,
                  watch.problem === "folder" || !active.length
                    ? []
                    : filters.folders
                        .filter((folder) => folder.missing)
                        .map((folder) => folder.name),
                  format.all,
                ),
                ...row(t`From`, filters.from, format.all),
                ...row(t`To or Cc`, filters.to, format.all),
                ...row(t`Subject has`, filters.subject, format.quoted),
              ]}
            />
          </Part>
          <span className="text-sm text-muted-foreground">{lastMatch}</span>
          {failure}
        </SettingsDialog>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t`Delete this watch?`}
        confirmLabel={t`Delete watch`}
        onConfirm={() => void deleteWatch()}
      >
        <span className="block font-medium">{name}</span>
        <Trans>Mail in the account is not changed.</Trans>
      </ConfirmDialog>
    </SettingsRow>
  );
}

function row(
  label: string,
  values: string[],
  format: (values: string[]) => string,
): [string, ReactNode][] {
  return values.length === 0 ? [] : [[label, format(values)]];
}

function WatchProblem({ watch }: { watch: WatchDto }) {
  const { t, i18n } = useLingui();
  switch (watch.problem) {
    case null:
      return null;
    case "check":
      return (
        <Attention>
          <Trans>
            Mail checks keep failing. The app will retry automatically.
          </Trans>
        </Attention>
      );
    case "signin":
      return (
        <Attention>
          <Trans>Paused. Sign in to the account again.</Trans>
        </Attention>
      );
    case "expired":
      return (
        <Attention>
          <Trans>Paused. Replace the expired Microsoft client secret.</Trans>
        </Attention>
      );
    case "approval":
      return (
        <Attention>
          <Trans>
            Paused. An administrator must approve the Microsoft app.
          </Trans>
        </Attention>
      );
    case "client":
      return (
        <Attention>
          {watch.connection.provider === "outlook" ? (
            <Trans>
              Paused. Microsoft rejected the client of this account.
            </Trans>
          ) : (
            <Trans>Paused. Google rejected the client of this account.</Trans>
          )}
        </Attention>
      );
    case "read":
      return (
        <Attention>
          <Trans>Paused. Read is off for this account.</Trans>
        </Attention>
      );
    case "folder": {
      const folders = watch.filters.folders;
      const active = folders.filter((folder) => !folder.missing);
      const missing = folders
        .filter((folder) => folder.missing)
        .map((folder) => folder.name);
      const names = new Intl.ListFormat(i18n.locale).format(missing);
      if (!active.length)
        return (
          <Attention>
            <span className="wrap-anywhere">
              {missing.length === 1
                ? t`Paused. The folder ${names} was deleted.`
                : t`Paused. All watched folders were deleted.`}
            </span>
          </Attention>
        );
      const remaining = new Intl.ListFormat(i18n.locale).format(
        active.map((folder) => folder.name),
      );
      return (
        <Attention>
          <span className="wrap-anywhere">
            {missing.length === 1
              ? t`Deleted folder: ${names}.`
              : t`Deleted folders: ${names}.`}{" "}
            {active.length === 1
              ? t`${remaining} is active.`
              : t`Other folders are still active.`}
          </span>
        </Attention>
      );
    }
  }
}

function Fix({ watch, className }: { watch: WatchDto; className?: string }) {
  if (watch.problem === "check") return null;
  const folder = watch.problem === "folder";
  return (
    <Button
      variant="outline"
      className={cn("pointer-coarse:h-11", className)}
      nativeButton={false}
      render={<Link to={folder ? "/" : "/settings/accounts"} />}
    >
      {folder ? (
        <Trans>Talk to the assistant</Trans>
      ) : (
        <Trans>Open connection</Trans>
      )}
    </Button>
  );
}
