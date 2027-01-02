import { Trans } from "@lingui/react/macro";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import {
  createIsomorphicFn,
  getGlobalStartContext,
} from "@tanstack/react-start";

import { ServerUnreachable } from "@/components/ServerUnreachable";
import { Button } from "@/components/ui/button";
import { keepAuthStatus, ServerUnreachableError } from "@/lib/authStatus";
import { orpc } from "@/lib/orpc";
import { onSessionEnded } from "@/lib/sessionEnded";

import * as TanstackQuery from "./lib/queryClient";
import { routeTree } from "./routeTree.gen";

const getCspNonce = createIsomorphicFn()
  // getGlobalStartContext() is always defined on the server
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  .server(() => getGlobalStartContext()!.nonce)
  .client(
    () =>
      (document.querySelector("meta[property=csp-nonce]") as HTMLMetaElement)
        .content,
  );

export const getRouter = () => {
  const rqContext = TanstackQuery.getContext();
  keepAuthStatus(rqContext.queryClient);

  const router = createRouter({
    routeTree,
    context: { ...rqContext },
    defaultPreload: "intent",
    scrollRestoration: true,
    scrollToTopSelectors: ["[data-page-body]"],
    Wrap: (props: { children: React.ReactNode }) => {
      return (
        <TanstackQuery.Provider {...rqContext}>
          {props.children}
        </TanstackQuery.Provider>
      );
    },
    ssr: { nonce: getCspNonce() },
    defaultErrorComponent: ErrorComponent,
    defaultNotFoundComponent: NotFoundComponent,
    // Repo convention is to use Tanstack Query to handle fetches, disabling stale time on Router so only Query controls caching.
    defaultPreloadStaleTime: 0,
  });

  setupRouterSsrQueryIntegration({
    router,
    queryClient: rqContext.queryClient,
  });

  if (typeof window !== "undefined") {
    onSessionEnded(() => {
      const location = router.latestLocation;
      if (location.pathname === "/login") return;
      if (!router.state.matches.some((match) => match.routeId === "/_app")) {
        return;
      }
      rqContext.queryClient.setQueryData(
        orpc.auth.status.queryKey(),
        (status) => status && { ...status, signedIn: false, accountId: null },
      );
      void router.navigate({
        to: "/login",
        ignoreBlocker: true,
        search: { reason: "expired", redirect: location.href },
      });
    });
  }

  return router;
};

function ErrorComponent({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  if (error instanceof ServerUnreachableError) return <ServerUnreachable />;
  return (
    <div className="flex grow flex-col items-center justify-center gap-2">
      <h1>
        <Trans>Something went wrong!</Trans>
      </h1>
      <p>{error.message}</p>
      <Button onClick={reset}>
        <Trans>Reload Page</Trans>
      </Button>
    </div>
  );
}

function NotFoundComponent() {
  return (
    <div className="flex grow flex-col items-center justify-center gap-2">
      <h1>
        <Trans>Page not found</Trans>
      </h1>
      <p>
        <Trans>The page you are looking for does not exist.</Trans>
      </p>
    </div>
  );
}
