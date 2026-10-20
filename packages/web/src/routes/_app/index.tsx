import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

export const Route = createFileRoute("/_app/")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Chat · AI Assistant`) }],
  }),
  component: () => null,
});
