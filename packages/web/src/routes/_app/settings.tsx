import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { PageTab, PageTabs, TabbedPage } from "./-frame/PageHeader";

export const Route = createFileRoute("/_app/settings")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Settings · AI Assistant`) }],
  }),
  component: SettingsLayout,
});

function SettingsLayout() {
  const { t } = useLingui();

  return (
    <TabbedPage
      title={<Trans>Settings</Trans>}
      tabs={
        <PageTabs label={t`Settings sections`}>
          <PageTab to="/settings/general">
            <Trans>General</Trans>
          </PageTab>
          <PageTab to="/settings/accounts">
            <Trans>Secrets & accounts</Trans>
          </PageTab>
          <PageTab to="/settings/triggers">
            <Trans>Triggers</Trans>
          </PageTab>
        </PageTabs>
      }
    >
      <Outlet />
    </TabbedPage>
  );
}
