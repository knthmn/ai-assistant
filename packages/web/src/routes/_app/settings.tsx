import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";
import { modelStatusQueryKey } from "@/lib/modelSettings";
import { client } from "@/lib/orpc";

import { PageTab, PageTabs, TabbedPage } from "./-frame/PageHeader";
import {
  needsSetup,
  connectionsQuery,
  connectionProblem,
  needsSignature,
  needsValue,
  secretsQuery,
  servicesQuery,
  pushNeedsSetup,
  watchesQuery,
  webhooksQuery,
} from "./-settings/settingsQueries";

export const Route = createFileRoute("/_app/settings")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Settings · AI Assistant`) }],
  }),
  component: SettingsLayout,
});

function AttentionDot() {
  const { t } = useLingui();
  return (
    <span
      role="img"
      aria-label={t`Needs attention`}
      className="ms-1.5 size-2 rounded-full bg-warning-foreground"
    />
  );
}

function SettingsLayout() {
  const models = useQuery({
    queryKey: modelStatusQueryKey,
    queryFn: () => client.models.status(),
  });
  const secrets = useQuery(secretsQuery);
  const services = useQuery(servicesQuery);
  const webhooks = useQuery(webhooksQuery);
  const watches = useQuery(watchesQuery);
  const connections = useQuery(connectionsQuery);
  const attention =
    connections.data?.connections.some(
      (c) => connectionProblem(c) || pushNeedsSetup(c, watches.data),
    ) ||
    secrets.data?.some((s) => s.pending !== null || needsValue(s)) ||
    services.data?.integrations.some(
      (s) => s.pendingConfiguration !== null || needsSetup(s),
    );
  const { t } = useLingui();

  return (
    <TabbedPage
      title={<Trans>Settings</Trans>}
      tabs={
        <PageTabs label={t`Settings sections`}>
          <PageTab to="/settings/models">
            <Trans>Models</Trans>
            {models.data?.ready === false && <AttentionDot />}
          </PageTab>
          <PageTab to="/settings/accounts">
            <Trans>Account and Secrets</Trans>
            {attention && <AttentionDot />}
          </PageTab>
          <PageTab to="/settings/triggers">
            <Trans>Triggers</Trans>
            {(webhooks.data?.some(needsSignature) ||
              watches.data?.watches.some((w) => w.problem !== null)) && (
              <AttentionDot />
            )}
          </PageTab>
          <PageTab to="/settings/general">
            <Trans>General</Trans>
          </PageTab>
        </PageTabs>
      }
    >
      <Outlet />
    </TabbedPage>
  );
}
