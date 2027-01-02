import { msg } from "@lingui/core/macro";
import { I18nProvider } from "@lingui/react";
import { TanStackDevtools } from "@tanstack/react-devtools";
import type { QueryClient } from "@tanstack/react-query";
import { ReactQueryDevtoolsPanel } from "@tanstack/react-query-devtools";
import {
  createRootRouteWithContext,
  HeadContent,
  redirect,
  Scripts,
} from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { type ReactNode, useEffect } from "react";

import { Toaster } from "@/components/ui/sonner";
import { OAUTH_CALLBACK_PATH } from "@/definitions/oauth.defn";
import { loadAuthStatus } from "@/lib/authStatus";
import { getI18n } from "@/lib/lingui";
import { followServerUi } from "@/lib/uiUpdate";

import appCss from "../globals.css?url";

interface RouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: getI18n()._(msg`AI Assistant`) },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.ico" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ],
  }),
  beforeLoad: async ({ context, location }) => {
    if (location.pathname === OAUTH_CALLBACK_PATH) return;
    const { signedIn, uiBuild } = await loadAuthStatus(context.queryClient);
    followServerUi(uiBuild);
    const isPublic = publicPaths.has(location.pathname);
    if (!signedIn && !isPublic) {
      redirect({
        to: "/login",
        search: location.href === "/" ? {} : { redirect: location.href },
        throw: true,
      });
    }
    if (signedIn && location.pathname === "/login") {
      redirect({ to: "/", throw: true });
    }
  },
  shellComponent: RootDocument,
});

const publicPaths = new Set(["/login", "/setup"]);

function RootDocument({ children }: { children: ReactNode }) {
  useEffect(() => {
    document.documentElement.setAttribute("data-hydrated", "true");
  }, []);

  const i18n = getI18n();

  return (
    <html lang={i18n.locale}>
      <head>
        <HeadContent />
      </head>
      <I18nProvider i18n={i18n}>
        <body>
          <div className="min-h-svh bg-background text-foreground">
            {children}
          </div>
          <Toaster />
          <TanStackDevtools
            config={{ position: "bottom-right" }}
            plugins={[
              {
                name: "TanStack Router",
                render: <TanStackRouterDevtoolsPanel />,
              },
              {
                name: "TanStack Query",
                render: <ReactQueryDevtoolsPanel />,
              },
            ]}
          />
          <Scripts />
        </body>
      </I18nProvider>
    </html>
  );
}
