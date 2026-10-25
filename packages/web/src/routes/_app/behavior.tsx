import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { PageTab, PageTabs, TabbedPage } from "./-frame/PageHeader";

export const Route = createFileRoute("/_app/behavior")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Behavior · AI Assistant`) }],
  }),
  component: BehaviorLayout,
});

function BehaviorLayout() {
  const { t } = useLingui();

  return (
    <TabbedPage
      title={<Trans>Behavior</Trans>}
      tabs={
        <PageTabs label={t`Behavior sections`}>
          <PageTab to="/behavior/instructions">
            <Trans>Instructions</Trans>
          </PageTab>
          <PageTab to="/behavior/notes">
            <Trans>Notes</Trans>
          </PageTab>
          <PageTab to="/behavior/skills">
            <Trans>Skills</Trans>
          </PageTab>
        </PageTabs>
      }
    >
      <Outlet />
    </TabbedPage>
  );
}
