import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import {
  ActivityIcon,
  BrainIcon,
  GlobeIcon,
  type LucideIcon,
  MessageSquareIcon,
  SettingsIcon,
} from "lucide-react";

export type NavItem = {
  to: "/" | "/behavior" | "/browser" | "/monitoring" | "/settings";
  exact: boolean;
  alsoActiveUnder?: readonly string[];
  icon: LucideIcon;
  label: MessageDescriptor;
};

export const navItems: NavItem[] = [
  {
    to: "/",
    exact: true,
    alsoActiveUnder: ["/threads", "/media"],
    icon: MessageSquareIcon,
    label: msg`Chat`,
  },
  { to: "/behavior", exact: false, icon: BrainIcon, label: msg`Behavior` },
  { to: "/browser", exact: false, icon: GlobeIcon, label: msg`Browser` },
  {
    to: "/monitoring",
    exact: false,
    icon: ActivityIcon,
    label: msg`Monitoring`,
  },
  { to: "/settings", exact: false, icon: SettingsIcon, label: msg`Settings` },
];

const ACTIVE_PROPS = {
  "data-status": "active",
  "aria-current": "page",
} as const;

export function extraActiveProps(item: NavItem, pathname: string) {
  const under = item.alsoActiveUnder ?? [];
  return under.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  )
    ? ACTIVE_PROPS
    : {};
}
