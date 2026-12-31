import { msg } from "@lingui/core/macro";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { useState } from "react";
import * as z from "zod";

import { getI18n } from "@/lib/lingui";

import { ApprovalList, type Review } from "../-settings/ApprovalList";
import { ConnectionsSection } from "../-settings/ConnectionsSection";
import { OAuthSection } from "../-settings/OAuthSection";
import { SecretsSection } from "../-settings/SecretsSection";

export const Route = createFileRoute("/_app/settings/accounts")({
  head: () => ({
    meta: [
      {
        title: getI18n()._(msg`Account and Secrets · Settings · AI Assistant`),
      },
    ],
  }),
  validateSearch: z.object({ oauth: z.enum(["connected"]).optional() }),
  component: AccountsSettings,
});

function AccountsSettings() {
  const [review, setReview] = useState<Review | null>(null);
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
      <ApprovalList review={review} onReview={setReview} />
      <ConnectionsSection
        connectedId={
          oauth === "connected" && hash.startsWith("connection-")
            ? hash.slice("connection-".length)
            : undefined
        }
        onConnectedShown={onConnectedShown}
      />
      <SecretsSection onReview={setReview} />
      <OAuthSection
        onReview={setReview}
        connectedIntegrationId={connectedIntegrationId}
        onConnectedShown={onConnectedShown}
      />
    </>
  );
}
