import { createORPCClient, ORPCError, onError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { SimpleCsrfProtectionLinkPlugin } from "@orpc/client/plugins";
import type { RouterClient } from "@orpc/server";
import { createRouterClient } from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import {
  createIsomorphicFn,
  getGlobalStartContext,
} from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

import { sessionEnded } from "@/lib/sessionEnded";
import { appRouter } from "@/server/endpoints/router";

const getORPCClient = createIsomorphicFn()
  .server(() =>
    createRouterClient(appRouter, {
      context: () => ({
        headers: getRequestHeaders(),
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        cradle: getGlobalStartContext()!.container.cradle,
      }),
    }),
  )
  .client((): RouterClient<typeof appRouter> => {
    const link = new RPCLink({
      url: `${window.location.origin}/api/rpc`,
      fetch: (request, init) => globalThis.fetch(request, init),
      plugins: [new SimpleCsrfProtectionLinkPlugin()],
      interceptors: [
        onError((error, { path }) => {
          if (
            error instanceof ORPCError &&
            error.code === "UNAUTHORIZED" &&
            path[0] !== "auth"
          ) {
            sessionEnded();
          }
        }),
      ],
    });

    return createORPCClient(link);
  });

export const client: RouterClient<typeof appRouter> = getORPCClient();
export const orpc = createTanstackQueryUtils(client);
