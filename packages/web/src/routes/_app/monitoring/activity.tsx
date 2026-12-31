import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

import { ActivityLevel, ActivityRange } from "@/definitions/activity.defn";
import { getI18n } from "@/lib/lingui";

import { ActivityPage } from "../-monitoring/ActivityPage";
import { VIEW_KEY } from "../-monitoring/activityViews";

export const Route = createFileRoute("/_app/monitoring/activity")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Activity · Monitoring · AI Assistant`) }],
  }),
  validateSearch: z.object({
    level: ActivityLevel.optional(),
    range: ActivityRange.optional(),
  }),
  component: ActivityRoute,
});

function ActivityRoute() {
  const { level = "info", range } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <ActivityPage
      minLevel={level}
      range={range}
      onFiltersChange={(filters, viewId) => {
        void navigate({
          search: {
            level: filters.minLevel === "info" ? undefined : filters.minLevel,
            range: filters.range,
          },
          state: (previous) => ({ ...previous, [VIEW_KEY]: viewId }),
          resetScroll: false,
          replace: true,
        });
      }}
    />
  );
}
