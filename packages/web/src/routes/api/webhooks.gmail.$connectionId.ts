import { createFileRoute } from "@tanstack/react-router";

import { gmailPushResponse } from "@/server/watches/gmailPushResponse";

export const Route = createFileRoute("/api/webhooks/gmail/$connectionId")({
  server: {
    handlers: {
      POST: ({ request, params, context }) =>
        gmailPushResponse({
          request,
          cradle: context.container.cradle,
          connectionId: params.connectionId,
        }),
    },
  },
});
