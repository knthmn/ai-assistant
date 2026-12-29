import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import Google from "@lobehub/icons/es/Google/components/Mono.js";
import Microsoft from "@lobehub/icons/es/Microsoft/components/Mono.js";
import Notion from "@lobehub/icons/es/Notion/components/Mono.js";
import { cn } from "cn";
import { ExternalLinkIcon } from "lucide-react";
import type { ReactNode } from "react";

import {
  oauthProviders,
  type ConnectionProvider,
} from "@/definitions/connection.defn";

const icons = { google: Google, notion: Notion, outlook: Microsoft };
export const providerNames = {
  google: msg`Google`,
  notion: msg`Notion`,
  outlook: msg`Outlook`,
};
export function ProviderIcon({
  provider,
  className,
}: {
  provider: ConnectionProvider;
  className?: string;
}) {
  const Icon = icons[provider];
  return <Icon aria-hidden className={className} />;
}
export function signsInWithBrowser(provider: ConnectionProvider) {
  return oauthProviders.some((name) => name === provider);
}

type ProviderText = {
  connect: string;
  read: string;
  write: string;
  send?: string;
  commands: string;
  warning: string;
  disconnect: string;
  kept: string;
};
export function useProviderText(provider: ConnectionProvider): ProviderText {
  const { t } = useLingui();
  switch (provider) {
    case "google":
      return {
        connect: t`Continue to Google`,
        read: t`Read mail, calendars and events.`,
        write: t`Edit drafts, labels and events without guests.`,
        send: t`Send mail without asking you. With Change, also edit events with guests and answer invitations.`,
        commands: t`Let scripts call Google without seeing the token.`,
        warning: t`With Change on, scripts can also send mail and invite people, even when Send is off.`,
        disconnect: t`The assistant loses access to this mail and calendar. The saved client ID and secret are deleted.`,
        kept: t`Nothing in the Google account is deleted.`,
      };
    case "outlook":
      return {
        connect: t`Continue to Microsoft`,
        read: t`Read mail, calendars and events.`,
        write: t`Edit drafts, folders, categories and events without guests.`,
        send: t`Send mail without asking you. With Change, also edit events with guests and answer invitations.`,
        commands: t`Let scripts call Microsoft without seeing the token.`,
        warning: t`With Change on, scripts can also email invitations, even when Send is off.`,
        disconnect: t`The assistant loses access to this mail and calendar. The saved client ID and secret are deleted.`,
        kept: t`Nothing in the Outlook account is deleted.`,
      };
    case "notion":
      return {
        connect: t`Connect`,
        read: t`Read pages, databases and comments.`,
        write: t`Create and edit pages, and add comments. Notion can notify people about them.`,
        commands: t`Let scripts call Notion without seeing the token.`,
        warning: t`Scripts can do anything the token can, even when Read and Change are off.`,
        disconnect: t`The assistant can no longer use this connection. The saved token is deleted.`,
        kept: t`Nothing in Notion is deleted.`,
      };
  }
}
export function OutsideLink({
  inline = false,
  href,
  children,
}: {
  href: string;
  inline?: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "inline-flex items-center gap-1 self-start text-sm underline underline-offset-3 pointer-coarse:min-h-11",
        inline && "pointer-coarse:-my-2.5",
      )}
    >
      {children}
      <ExternalLinkIcon aria-hidden className="size-3.5" />
    </a>
  );
}

export function MicrosoftAccountLink({
  personal,
}: {
  personal: boolean | undefined;
}) {
  const { t } = useLingui();
  return (
    <OutsideLink
      href={
        personal
          ? "https://account.live.com/consent/Manage"
          : "https://myapplications.microsoft.com/"
      }
    >
      {t`Open your Microsoft account`}
    </OutsideLink>
  );
}
