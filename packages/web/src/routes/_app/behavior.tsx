import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { skillsQuery } from "./-behavior/skillsQuery";
import { PageTab, PageTabs, TabbedPage } from "./-frame/PageHeader";

export const Route = createFileRoute("/_app/behavior")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Behavior · AI Assistant`) }],
  }),
  component: BehaviorLayout,
});

function BehaviorLayout() {
  const { t } = useLingui();
  const problems = useQuery({
    ...skillsQuery,
    select: (data) => data.skills.some((skill) => skill.problem !== null),
  });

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
            {problems.data ? (
              <span
                role="img"
                aria-label={t`Needs attention`}
                className="ms-1.5 size-2 rounded-full bg-warning-foreground"
              />
            ) : null}
          </PageTab>
        </PageTabs>
      }
    >
      <Outlet />
    </TabbedPage>
  );
}
