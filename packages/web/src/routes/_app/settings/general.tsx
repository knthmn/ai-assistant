import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { AccountSection } from "../-settings/AccountSection";
import { ModelSettingsSection } from "../-settings/ModelSettingsSection";
import { NotificationsSection } from "../-settings/NotificationsSection";
import { WebSettingsSection } from "../-settings/WebSettingsSection";

export const Route = createFileRoute("/_app/settings/general")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`General · Settings · AI Assistant`) }],
  }),
  component: GeneralSettings,
});

function GeneralSettings() {
  return (
    <>
      <ModelSettingsSection />
      <WebSettingsSection />
      <NotificationsSection />
      <AccountSection />
    </>
  );
}
