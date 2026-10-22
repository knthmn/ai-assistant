import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { BrowserPage } from "./-browser/BrowserPage";

export const Route = createFileRoute("/_app/browser")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Browser · AI Assistant`) }],
  }),
  component: BrowserPage,
});
