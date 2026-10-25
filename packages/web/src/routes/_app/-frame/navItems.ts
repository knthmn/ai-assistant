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
  icon: LucideIcon;
  label: MessageDescriptor;
};

export const navItems: NavItem[] = [
  { to: "/", exact: true, icon: MessageSquareIcon, label: msg`Chat` },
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
