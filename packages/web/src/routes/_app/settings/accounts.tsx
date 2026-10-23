import { msg } from "@lingui/core/macro";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import * as z from "zod";

import { getI18n } from "@/lib/lingui";

import { OAuthSection } from "../-settings/OAuthSection";
import { SecretsSection } from "../-settings/SecretsSection";

export const Route = createFileRoute("/_app/settings/accounts")({
  head: () => ({
    meta: [
      { title: getI18n()._(msg`Secrets & accounts · Settings · AI Assistant`) },
    ],
  }),
  validateSearch: z.object({ oauth: z.enum(["connected"]).optional() }),
  component: AccountsSettings,
});

function AccountsSettings() {
  const { oauth } = Route.useSearch();
  const hash = useLocation({ select: (location) => location.hash });
  const navigate = Route.useNavigate();
  const connectedIntegrationId =
    oauth === "connected" && hash.startsWith("oauth-")
      ? hash.slice("oauth-".length)
      : undefined;
  function onConnectedShown() {
    void navigate({
      search: {},
      hash,
      replace: true,
      resetScroll: false,
      hashScrollIntoView: false,
    });
  }
  return (
    <>
      <SecretsSection />
      <OAuthSection
        connectedIntegrationId={connectedIntegrationId}
        onConnectedShown={onConnectedShown}
      />
    </>
  );
}
