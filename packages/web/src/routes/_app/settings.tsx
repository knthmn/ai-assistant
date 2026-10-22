import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { MemorySection } from "./-settings/MemorySection";
import { SecretsSection } from "./-settings/SecretsSection";
import { WebSettingsSection } from "./-settings/WebSettingsSection";

export const Route = createFileRoute("/_app/settings")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Settings · AI Assistant`) }],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-6">
        <h1 tabIndex={-1} className="text-xl font-semibold outline-none">
          <Trans>Settings</Trans>
        </h1>
        <WebSettingsSection />
        <SecretsSection />
        <MemorySection />
      </div>
    </div>
  );
}
