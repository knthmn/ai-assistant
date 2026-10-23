import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { TimersSection } from "../-settings/TimersSection";
import { WebhooksSection } from "../-settings/WebhooksSection";

export const Route = createFileRoute("/_app/settings/triggers")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Triggers · Settings · AI Assistant`) }],
  }),
  component: TriggersSettings,
});

function TriggersSettings() {
  return (
    <>
      <TimersSection />
      <WebhooksSection />
    </>
  );
}
