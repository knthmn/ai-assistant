import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { ModelSettingsSection } from "../-settings/ModelSettingsSection";

export const Route = createFileRoute("/_app/settings/models")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Models · Settings · AI Assistant`) }],
  }),
  component: ModelSettingsSection,
});
