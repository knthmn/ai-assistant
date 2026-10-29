import { createFileRoute } from "@tanstack/react-router";

import { assetLinksResponse } from "@/server/web/nativeApps";
import type { AppStartContext } from "@/start";

export const Route = createFileRoute("/.well-known/assetlinks.json")({
  server: {
    handlers: {
      GET: ({ context }: { context: AppStartContext }) =>
        assetLinksResponse(context.container.cradle.config.nativeApps),
    },
  },
});
