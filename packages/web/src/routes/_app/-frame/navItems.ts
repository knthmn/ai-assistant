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
  alsoActiveUnder?: string;
  icon: LucideIcon;
  label: MessageDescriptor;
};

export const navItems: NavItem[] = [
  {
    to: "/",
    exact: true,
    alsoActiveUnder: "/threads",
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
  const under = item.alsoActiveUnder;
  return under !== undefined &&
    (pathname === under || pathname.startsWith(`${under}/`))
    ? ACTIVE_PROPS
    : {};
}
