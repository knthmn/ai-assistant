import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { PageTab, PageTabs, TabbedPage } from "./-frame/PageHeader";

export const Route = createFileRoute("/_app/memory")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Memory · AI Assistant`) }],
  }),
  component: MemoryLayout,
});

function MemoryLayout() {
  const { t } = useLingui();

  return (
    <TabbedPage
      title={<Trans>Memory</Trans>}
      tabs={
        <PageTabs label={t`Memory sections`}>
          <PageTab to="/memory/notes">
            <Trans>Notes</Trans>
          </PageTab>
          <PageTab to="/memory/skills">
            <Trans>Skills</Trans>
          </PageTab>
        </PageTabs>
      }
    >
      <Outlet />
    </TabbedPage>
  );
}
