import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { OverviewPage } from "../-monitoring/OverviewPage";

export const Route = createFileRoute("/_app/monitoring/overview")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Overview · Monitoring · AI Assistant`) }],
  }),
  component: OverviewPage,
});
