import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import {
  ActivityIcon,
  BrainIcon,
  type LucideIcon,
  SettingsIcon,
} from "lucide-react";
import type { MouseEvent } from "react";

export type NavItem = {
  to: "/behavior" | "/monitoring" | "/settings";
  icon: LucideIcon;
  label: MessageDescriptor;
};

export const navItems: NavItem[] = [
  { to: "/behavior", icon: BrainIcon, label: msg`Behavior` },
  { to: "/monitoring", icon: ActivityIcon, label: msg`Monitoring` },
  { to: "/settings", icon: SettingsIcon, label: msg`Settings` },
];

export type NavLinkClick = (event: MouseEvent<HTMLAnchorElement>) => void;

export const NAV_ROW_CLASS =
  "flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-sm focus-ring outline-none hover:bg-muted data-[status=active]:bg-selected data-[status=active]:font-semibold data-[status=active]:text-selected-foreground md:pointer-fine:min-h-9";

export function isPlainClick(event: MouseEvent) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}
