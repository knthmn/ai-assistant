import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";

import { getI18n } from "@/lib/lingui";

import { MemorySection } from "./-settings/MemorySection";
import { SecretsSection } from "./-settings/SecretsSection";
import { SkillsSection } from "./-settings/SkillsSection";
import { TimersSection } from "./-settings/TimersSection";
import { WebSettingsSection } from "./-settings/WebSettingsSection";

export const Route = createFileRoute("/_app/settings")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Settings · AI Assistant`) }],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className="h-full overflow-y-auto outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-6">
        <h1
          id={headingId}
          tabIndex={-1}
          className="text-xl font-semibold outline-none"
        >
          <Trans>Settings</Trans>
        </h1>
        <WebSettingsSection />
        <SecretsSection />
        <TimersSection />
        <MemorySection />
        <SkillsSection />
      </div>
    </section>
  );
}
