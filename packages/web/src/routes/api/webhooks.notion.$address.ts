import { createFileRoute } from "@tanstack/react-router";

import { notionPushResponse } from "@/server/watches/notionPushResponse";

export const Route = createFileRoute("/api/webhooks/notion/$address")({
  server: {
    handlers: {
      POST: ({ request, params, context }) =>
        notionPushResponse(
          request,
          params.address,
          context.container.cradle.notionPush,
        ),
    },
  },
});
