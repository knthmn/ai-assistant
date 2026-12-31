import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { PageTab, PageTabs, TabbedPage } from "./-frame/PageHeader";
import { ActivityConnectionContext } from "./-monitoring/activityConnection";
import { useActivityStream } from "./-monitoring/useActivityStream";

export const Route = createFileRoute("/_app/monitoring")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Monitoring · AI Assistant`) }],
  }),
  component: MonitoringLayout,
});

function MonitoringLayout() {
  const { t } = useLingui();
  const connection = useActivityStream();

  return (
    <TabbedPage
      title={<Trans>Monitoring</Trans>}
      tabs={
        <PageTabs label={t`Monitoring sections`}>
          <PageTab to="/monitoring/overview">
            <Trans>Overview</Trans>
          </PageTab>
          <PageTab to="/monitoring/activity">
            <Trans>Activity</Trans>
          </PageTab>
        </PageTabs>
      }
    >
      <ActivityConnectionContext value={connection}>
        <Outlet />
      </ActivityConnectionContext>
    </TabbedPage>
  );
}
