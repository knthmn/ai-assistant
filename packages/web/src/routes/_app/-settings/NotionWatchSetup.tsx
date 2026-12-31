import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { type ReactElement, useRef, useState, useTransition } from "react";

import { LoadState, StatusMessage } from "@/components/layout/status";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { ConnectionDto } from "@/definitions/connection.defn";
import type {
  NotionSetupChangeInput,
  NotionSetupDto,
} from "@/definitions/watch.defn";
import { formatRelative } from "@/lib/formatRelative";
import { client } from "@/lib/orpc";

import { CopyValue } from "./ConnectionFields";
import { ProviderIcon } from "./connectionProviders";
import { NotionPortalLink } from "./NotionFields";
import { Attention, Part, SettingsDialog } from "./SettingsDialog";
import { connectionsQuery, watchesQuery } from "./settingsQueries";
import { useNow } from "./settingsShared";

function SetupTime({ date, expiry = false }: { date: Date; expiry?: boolean }) {
  const { i18n } = useLingui();
  const now = useNow();
  const relative = formatRelative(date, now, i18n.locale);
  return (
    <time
      className="tabular-nums"
      dateTime={date.toISOString()}
      title={new Intl.DateTimeFormat(i18n.locale, {
        dateStyle: "full",
        timeStyle: "short",
      }).format(date)}
    >
      {expiry ? (
        <Trans>Setup expires {relative}.</Trans>
      ) : (
        <Trans>Last notification {relative}</Trans>
      )}
    </time>
  );
}

export function useNotionWatchSetup({
  connection,
  watchCount,
  countStatus,
  disabled,
}: {
  connection: ConnectionDto | undefined;
  watchCount: number;
  countStatus: ReactElement | false;
  disabled: boolean;
}) {
  const { t } = useLingui();
  const cache = useQueryClient();
  const [panel, setPanel] = useState<
    "setup" | { resetRevision: string } | null
  >(null);
  const [error, setError] = useState("");
  const cancel = useRef<HTMLButtonElement>(null);
  const queryKey = ["notion-watch-setup", connection?.id];
  const query = useQuery({
    queryKey,
    queryFn: connection
      ? () => client.watch.notionSetup({ connectionId: connection.id })
      : skipToken,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: ({ state: { data, status } }) => {
      if (status === "error") return false;
      if (data?.state === "waiting") return 2000;
      if (data?.state === "received" && data.expiresAt)
        return Math.max(1000, data.expiresAt.getTime() - Date.now());
      return false;
    },
  });
  const changing = useRef(false);
  const change = useMutation({
    gcTime: 0,
    mutationFn: async (input: NotionSetupChangeInput) => {
      const next = await client.watch.changeNotionSetup(input);
      await cache.cancelQueries({ queryKey });
      cache.setQueryData(queryKey, next);
    },
    onSettled: () => {
      changing.current = false;
    },
    onSuccess: (_, input) => {
      setPanel(input.action === "start" ? "setup" : null);
      if (input.action !== "start")
        void cache.invalidateQueries({ queryKey: watchesQuery.queryKey });
    },
    onError: async (failure) => {
      const code: unknown = failure instanceof ORPCError ? failure.code : null;
      setError(
        code === "HTTPS_REQUIRED"
          ? t`Notion needs a public HTTPS address. Configure HTTPS for this app and try again.`
          : code === "SETUP_CHANGED"
            ? t`The setup or watch count changed. Review the current setup and try again.`
            : code === "CONNECTION_NOT_FOUND"
              ? t`This connection is no longer available. Close it and choose another connection.`
              : t`Could not update watch setup. Check the current setup and try again.`,
      );
      if (code === "CONNECTION_NOT_FOUND")
        void cache.invalidateQueries({ queryKey: connectionsQuery.queryKey });
      await Promise.all([
        query.refetch(),
        cache.invalidateQueries({ queryKey: watchesQuery.queryKey }),
      ]);
    },
  });
  const setup = query.data;
  const busy = change.isPending;
  if (!connection) return { busy, part: null, dialog: null };
  const feedback = !query.isError && error && (
    <StatusMessage tone="error">{error}</StatusMessage>
  );
  const loading = (
    <LoadState
      failed={query.isError}
      retrying={query.isFetching}
      onRetry={() => void query.refetch()}
      loading={t`Loading watch setup…`}
      error={
        query.error instanceof ORPCError &&
        query.error.code === "CONNECTION_NOT_FOUND"
          ? t`This connection is no longer available. Close it and choose another connection.`
          : t`Could not load watch setup. Try again.`
      }
    />
  );
  if (!setup || (query.isError && !panel))
    return {
      busy,
      dialog: null,
      part: (
        <Part title={t`Watches`}>
          {loading}
          {feedback}
        </Part>
      ),
    };
  const { state, lastNotificationAt, expiresAt } = setup;
  const enabled = state === "enabled";
  const expired = state === "expired";
  const reset = panel !== null && panel !== "setup";
  const changed = reset
    ? panel.resetRevision !== setup.revision || !enabled
    : enabled || state === "none";
  const close = () => {
    setPanel(null);
    setError("");
  };
  const submit = (action: NotionSetupChangeInput["action"]) => {
    if (changing.current || countStatus || query.isError) return;
    changing.current = true;
    setError("");
    change.mutate({
      connectionId: connection.id,
      action,
      watchCount,
      revision: setup.revision,
    });
  };
  const part = (
    <Part
      title={t`Watches`}
      extra={
        <Button
          type="button"
          variant="outline"
          disabled={disabled || !!countStatus}
          isPending={busy}
          onClick={() => {
            setError("");
            if (state === "none") submit("start");
            else
              setPanel(enabled ? { resetRevision: setup.revision } : "setup");
          }}
        >
          {enabled
            ? t`Reset setup`
            : state === "none"
              ? t`Set up watches`
              : expired
                ? t`Start again`
                : t`Continue setup`}
        </Button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        {enabled ? (
          <>
            <p>
              {lastNotificationAt ? (
                <SetupTime date={lastNotificationAt} />
              ) : (
                t`No notifications yet.`
              )}
            </p>
            <span className="text-foreground">
              <NotionPortalLink>{t`Check subscription`}</NotionPortalLink>
            </span>
          </>
        ) : expired ? (
          <Attention>{t`Setup expired.`}</Attention>
        ) : expiresAt ? (
          <p>
            <SetupTime date={expiresAt} expiry />
          </p>
        ) : (
          <p>{t`Requires a public HTTPS address.`}</p>
        )}
      </div>
      {countStatus}
      {feedback}
    </Part>
  );
  const stale = (
    <Attention>{t`Watch setup changed. Close this dialog to see the current setup.`}</Attention>
  );
  const icon = (
    <ProviderIcon
      provider="notion"
      className="mt-0.5 size-5 shrink-0 self-start"
    />
  );
  const dialog = reset ? (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <AlertDialogContent
        initialFocus={cancel}
        className="max-h-[calc(100dvh-1rem)] gap-0 overflow-y-auto p-0 wrap-anywhere data-[size=default]:max-w-[calc(100%-1rem)] data-[size=default]:sm:max-w-130 pointer-coarse:[&_button]:min-h-11"
      >
        <AlertDialogTitle className="flex items-center gap-2.5 border-b px-5 py-3 text-base/6 font-semibold">
          {icon}
          {t`Reset watch setup?`}
        </AlertDialogTitle>
        <div className="p-5">
          <Part title={connection.name}>
            {query.isError
              ? loading
              : changed
                ? stale
                : countStatus || (
                    <AlertDialogDescription className="text-foreground">
                      <Plural
                        value={watchCount}
                        _0="This stops the old address."
                        one="This stops the old address and pauses # watch. Pending matches are lost."
                        other="This stops the old address and pauses # watches. Pending matches are lost."
                      />{" "}
                      <Trans>
                        Delete the old subscription in{" "}
                        <NotionPortalLink>Notion</NotionPortalLink> and set up a
                        new one.
                      </Trans>
                    </AlertDialogDescription>
                  )}
            {!changed && feedback}
          </Part>
        </div>
        <div className="flex justify-end gap-2 border-t px-5 py-3">
          <Button
            ref={cancel}
            variant="outline"
            disabled={busy}
            onClick={close}
          >{t`Cancel`}</Button>
          {!changed && !query.isError && (
            <Button
              variant="destructive"
              disabled={!!countStatus}
              isPending={busy}
              onClick={() => {
                submit("reset");
              }}
            >{t`Reset setup`}</Button>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  ) : (
    panel && (
      <SettingsDialog
        key="notion-watch-setup"
        title={t`Set up watches`}
        icon={icon}
        busy={busy}
        onClose={close}
        footer={
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={close}
            >{t`Close`}</Button>
            {!changed && !query.isError && (
              <Button
                disabled={!!countStatus || state === "waiting"}
                isPending={busy}
                onClick={() => {
                  submit(expired ? "start" : "enable");
                }}
              >
                {expired ? t`Start again` : t`Enable watches`}
              </Button>
            )}
          </>
        }
      >
        <Part title={connection.name}>
          {query.isError ? (
            loading
          ) : changed ? (
            stale
          ) : expired ? (
            <Attention>{t`Setup expired. Start again with a new subscription in Notion.`}</Attention>
          ) : (
            <SetupSteps
              key={setup.endpoint}
              setup={setup}
              connectionId={connection.id}
              onRefresh={() => void query.refetch()}
            />
          )}
          {!query.isError && countStatus}
          {!changed && feedback}
        </Part>
      </SettingsDialog>
    )
  );
  return { busy, part, dialog };
}

function SetupSteps({
  setup,
  connectionId,
  onRefresh,
}: {
  setup: NotionSetupDto;
  connectionId: string;
  onRefresh: () => void;
}) {
  const { t } = useLingui();
  const [copying, startCopy] = useTransition();
  const [status, setStatus] = useState<"copied" | "failed" | null>(null);
  const received = setup.state === "received";
  const comment = "comment.created";
  const content = "page.content_updated";
  const properties = "page.properties_updated";
  function copy() {
    if (!received || copying) return;
    setStatus(null);
    startCopy(async () => {
      try {
        const token = client.watch
          .copyNotionToken({ connectionId, revision: setup.revision })
          .then((result) => result.token);
        if (
          typeof ClipboardItem !== "undefined" &&
          typeof navigator.clipboard?.write === "function"
        ) {
          void token.catch(() => undefined);
          await navigator.clipboard.write([
            new ClipboardItem({ "text/plain": token }),
          ]);
        } else {
          const value = await token;
          await navigator.clipboard.writeText(value);
        }
        setStatus("copied");
      } catch {
        setStatus("failed");
        onRefresh();
      }
    });
  }
  return (
    <>
      <ol className="list-decimal space-y-3 ps-5 text-sm text-pretty">
        <li>
          <Trans>
            Open <NotionPortalLink>Notion connections</NotionPortalLink>. In
            Webhooks, add a subscription with this public HTTPS address.
          </Trans>
          {setup.endpoint && (
            <div className="pt-2">
              <CopyValue wrap label={t`Copy address`} value={setup.endpoint} />
            </div>
          )}
        </li>
        <li>
          <Trans>
            Choose <code className="text-xs">{comment}</code>,{" "}
            <code className="text-xs">{content}</code> and{" "}
            <code className="text-xs">{properties}</code>. For comments, also
            turn on Read comments in Notion.
          </Trans>
        </li>
        <li>
          <div className="min-h-13 max-sm:min-h-14" role="status">
            {received
              ? t`Paste the verification token into Notion and select Verify subscription.`
              : t`Waiting for a token. If needed, select Resend token in Notion.`}
          </div>
          <Button
            variant="outline"
            disabled={!received}
            isPending={copying}
            onClick={copy}
          >{t`Copy verification token`}</Button>
          <StatusMessage tone={status === "failed" ? "error" : "muted"}>
            {status === "copied"
              ? t`Copied`
              : status === "failed"
                ? t`Could not copy the token. Allow clipboard access and try again before setup expires.`
                : null}
          </StatusMessage>
        </li>
      </ol>
      <div className="min-h-5 max-sm:min-h-10">
        <Attention>{t`Enable watches only after Notion accepts the token.`}</Attention>
      </div>
      {setup.expiresAt && (
        <p className="pt-1 text-sm text-muted-foreground">
          <SetupTime date={setup.expiresAt} expiry />
        </p>
      )}
    </>
  );
}
