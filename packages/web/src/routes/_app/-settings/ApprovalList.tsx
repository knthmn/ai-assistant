import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type RefObject, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import {
  changesOAuthCredentials,
  type OAuthConfiguration,
  type OAuthIntegrationDto,
} from "@/definitions/oauth.defn";
import {
  secretHostCovered,
  type SecretDto,
  type SecretProposal,
} from "@/definitions/secret.defn";
import { client } from "@/lib/orpc";

import {
  changedFields,
  newSecretHosts,
  OAuthConfigurationChange,
} from "./OAuthConfiguration";
import {
  secretChangeCount,
  secretChanges,
  secretName,
  SecretReview,
} from "./SecretReview";
import { Attention, SettingsDialog } from "./SettingsDialog";
import { SettingsList, SettingsSection } from "./SettingsList";
import { secretsQuery, servicesQuery } from "./settingsQueries";

export type Review =
  | { kind: "secret"; item: SecretDto; pending: SecretProposal }
  | { kind: "service"; item: OAuthIntegrationDto; pending: OAuthConfiguration };

function useRequestText() {
  const { t } = useLingui();
  return (request: Review) => {
    const { item } = request;
    const name = item.description || item.key;
    const change = t`Change ${name}?`;
    const approve = t`Approve`;
    const more = (summary: string, count: number) =>
      count < 2
        ? summary
        : t`${summary} and ${plural(count - 1, { one: "# more change", other: "# more changes" })}`;
    if (request.kind === "secret") {
      const { item: secret, pending: proposal } = request;
      if (proposal.delete)
        return {
          title: t`Delete ${name}?`,
          summary: t`Delete this secret`,
          approve: t`Delete secret`,
        };
      if (proposal.source)
        return {
          title: t`Use a new value for ${name}?`,
          summary:
            proposal.source === "generate"
              ? t`Use a generated value`
              : t`Use a new value from a command`,
          approve,
        };
      const changes = secretChanges(secret, proposal);
      const count = secretChangeCount(changes);
      if (count === 1 && changes[1] && proposal.mode === "reveal")
        return {
          title: t`Let commands read ${name}?`,
          summary: t`Let commands read it`,
          approve: t`Approve change`,
        };
      const summary =
        secret.mode !== proposal.mode && proposal.mode === "reveal"
          ? t`Let commands read it`
          : proposal.hosts.some(
                (host) => !secretHostCovered(host, secret.hosts),
              )
            ? t`Send it to new hosts`
            : secret.key !== proposal.key
              ? t`Rename the key`
              : changes[1]
                ? t`Stop commands from reading it`
                : changes[2]
                  ? t`Remove hosts`
                  : changes[3]
                    ? t`Change the name`
                    : t`Change the group`;
      return {
        title: change,
        summary: more(summary, count),
        approve: count > 1 ? t`Approve all` : approve,
      };
    }
    const active = request.item.activeConfiguration;
    const proposed = request.pending;
    if (!active)
      return {
        title: t`Add ${name}?`,
        summary: proposed.allowReveal
          ? t`Add this OAuth service and let commands read its access token`
          : t`Add this OAuth service`,
        approve,
      };
    const reveal = proposed.allowReveal && !active.allowReveal;
    const count = changedFields(active, proposed).length;
    const summary = reveal
      ? t`Let commands read its access token`
      : request.item.clientSecretSet &&
          newSecretHosts(active, proposed).length > 0
        ? t`Send the client secret to a new host`
        : request.item.accounts.length > 0 &&
            changesOAuthCredentials(active, proposed)
          ? t`Disconnect linked accounts`
          : active.apiHosts.join() !== proposed.apiHosts.join()
            ? t`Change API hosts`
            : t`Change this OAuth service`;
    return {
      title:
        reveal && count === 1
          ? t`Let commands read the access token of ${name}?`
          : change,
      summary: more(summary, count),
      approve: count > 1 ? t`Approve change` : approve,
    };
  };
}

export function ApprovalList({
  review,
  onReview,
}: {
  review: Review | null;
  onReview: (request: Review | null) => void;
}) {
  const { t } = useLingui();
  const secrets = useQuery(secretsQuery);
  const services = useQuery(servicesQuery);
  const describe = useRequestText();
  const requests: Review[] = [];
  for (const item of secrets.data ?? [])
    if (item.pending)
      requests.push({ kind: "secret", item, pending: item.pending });
  for (const item of services.data?.integrations ?? [])
    if (item.pendingConfiguration)
      requests.push({
        kind: "service",
        item,
        pending: item.pendingConfiguration,
      });
  const current = requests.find(
    (x) => x.kind === review?.kind && x.item.id === review.item.id,
  );
  const [status, setStatus] = useState("");
  const ref = useRef<HTMLParagraphElement>(null);
  const count = requests.length;
  return (
    <SettingsSection title={<Trans>To review ({count})</Trans>}>
      <StatusMessage ref={ref}>{status}</StatusMessage>
      {count === 0 ? (
        <p className="border-y py-3 text-sm text-muted-foreground">
          {secrets.isError || services.isError ? (
            <Trans>Could not load all requests. Retry below.</Trans>
          ) : secrets.isPending || services.isPending ? (
            <Trans>Loading requests…</Trans>
          ) : (
            <Trans>Nothing to review.</Trans>
          )}
        </p>
      ) : (
        <SettingsList
          items={requests}
          find={t`Find a request`}
          text={(r) =>
            [r.item.description, r.item.key, describe(r).summary].join(" ")
          }
        >
          {(request) => {
            const name =
              request.kind === "secret"
                ? secretName(request.item)
                : request.item.description;
            const { summary } = describe(request);
            return (
              <li
                key={`${request.kind}:${request.item.id}`}
                className="relative flex items-center gap-3 py-3"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <span title={name} className="truncate font-medium">
                    {name}
                  </span>
                  {request.kind === "service" && (
                    <code className="truncate text-xs text-muted-foreground">
                      {request.item.key}
                    </code>
                  )}
                  <span className="text-sm text-muted-foreground">
                    {summary}
                  </span>
                </div>
                <Button
                  variant="outline"
                  aria-label={t`Review ${name}: ${summary}`}
                  className="after:absolute after:inset-0 pointer-coarse:h-11"
                  onClick={() => {
                    setStatus("");
                    onReview(request);
                  }}
                >
                  <Trans>Review</Trans>
                </Button>
              </li>
            );
          }}
        </SettingsList>
      )}
      {review && (
        <ReviewDialog
          statusRef={ref}
          key={`${review.kind}:${review.item.id}:${String(review.item.revision)}`}
          review={review}
          current={current}
          onReview={onReview}
          onDone={(approved) => {
            flushSync(() => {
              onReview(null);
              setStatus(approved ? t`Change approved.` : t`Change rejected.`);
            });
            ref.current?.focus();
          }}
        />
      )}
    </SettingsSection>
  );
}

function ReviewDialog({
  review,
  current,
  onReview,
  statusRef,
  onDone,
}: {
  review: Review;
  current: Review | undefined;
  onReview: (request: Review | null) => void;
  statusRef: RefObject<HTMLElement | null>;
  onDone: (approved: boolean) => void;
}) {
  const complete = useRef(false);
  const { t } = useLingui();
  const { title, approve } = useRequestText()(review);
  const cache = useQueryClient();
  const [conflict, setConflict] = useState(false);
  const busy = useRef(false);
  const deleting = review.kind === "secret" && review.pending.delete;
  const key =
    review.kind === "secret" ? secretsQuery.queryKey : servicesQuery.queryKey;
  const target = { id: review.item.id, revision: review.item.revision };
  const decision = useMutation({
    mutationFn: async (accept: boolean) => {
      const action = accept ? "approve" : "reject";
      if (review.kind === "secret") {
        const next = await client.secret[action](target);
        await cache.cancelQueries({ queryKey: secretsQuery.queryKey });
        cache.setQueryData(secretsQuery.queryKey, (list) =>
          list?.flatMap((item) =>
            item.id !== target.id || item.revision > target.revision
              ? [item]
              : next
                ? [next]
                : [],
          ),
        );
      } else {
        const next = await client.oauth[action](target);
        await cache.cancelQueries({ queryKey: servicesQuery.queryKey });
        cache.setQueryData(
          servicesQuery.queryKey,
          (data) =>
            data && {
              ...data,
              integrations: data.integrations.map((item) =>
                item.id === target.id && item.revision === target.revision
                  ? next
                  : item,
              ),
            },
        );
      }
    },
    gcTime: 0,
  });
  const stale = conflict || current?.item.revision !== target.revision;
  async function decide(accept: boolean) {
    if (busy.current || stale) return;
    busy.current = true;
    try {
      await decision.mutateAsync(accept);
      complete.current = true;
      onDone(accept);
    } catch (error) {
      if (
        error instanceof ORPCError &&
        [
          "SECRET_CHANGED",
          "SECRET_NOT_FOUND",
          "NO_PENDING_CHANGE",
          "OAUTH_CHANGED",
          "OAUTH_NOT_FOUND",
        ].includes(String(error.code))
      )
        setConflict(true);
    } finally {
      busy.current = false;
      void cache.invalidateQueries({ queryKey: key });
    }
  }
  const close = () => {
    onReview(null);
  };
  const pending = decision.isPending;
  if (stale && !pending)
    return (
      <SettingsDialog
        title={title}
        onClose={close}
        footer={
          <>
            <Button variant="outline" onClick={close}>
              <Trans>Close</Trans>
            </Button>
            {current && current.item.revision !== target.revision && (
              <Button
                onClick={() => {
                  onReview(current);
                }}
              >
                <Trans>Show the new request</Trans>
              </Button>
            )}
          </>
        }
      >
        <div role="alert">
          <Attention>
            {current ? (
              <Trans>
                This request changed while it was open. Nothing was approved.
                Reload if the new request is not shown.
              </Trans>
            ) : (
              <Trans>
                This request is no longer pending. Nothing was approved.
              </Trans>
            )}
          </Attention>
        </div>
      </SettingsDialog>
    );
  return (
    <SettingsDialog
      title={title}
      finalFocus={() => (complete.current ? statusRef.current : null)}
      wide={!deleting}
      busy={pending}
      onClose={close}
      footer={
        <>
          {decision.isError && (
            <p role="alert" className="w-full text-destructive">
              <Trans>Could not save the decision. Try again.</Trans>
            </p>
          )}
          <Button
            variant="ghost"
            className="-ms-2.5 me-auto"
            disabled={pending}
            onClick={close}
          >
            <Trans>Decide later</Trans>
          </Button>
          <Button
            variant="outline"
            isPending={pending && !decision.variables}
            disabled={pending && decision.variables}
            onClick={() => void decide(false)}
          >
            {deleting ? t`Keep it` : t`Reject`}
          </Button>
          <Button
            variant={deleting ? "destructive" : "default"}
            isPending={pending && decision.variables}
            disabled={pending && !decision.variables}
            onClick={() => void decide(true)}
          >
            {approve}
          </Button>
        </>
      }
    >
      {review.kind === "secret" ? (
        <SecretReview secret={review.item} pending={review.pending} />
      ) : (
        <OAuthConfigurationChange
          integration={review.item}
          pending={review.pending}
        />
      )}
    </SettingsDialog>
  );
}
