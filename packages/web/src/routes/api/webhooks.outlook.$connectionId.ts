import { createFileRoute } from "@tanstack/react-router";

import { outlookPushResponse } from "@/server/watches/outlookSubscriptions";

export const Route = createFileRoute("/api/webhooks/outlook/$connectionId")({
  server: {
    handlers: {
      POST: ({ request, params, context }) =>
        outlookPushResponse({
          request,
          cradle: context.container.cradle,
          connectionId: params.connectionId,
        }),
    },
  },
});
