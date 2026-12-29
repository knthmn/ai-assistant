import { useBrowserOpen } from "../-browser/browserPanelState";
import {
  SPLIT_CHAT_COLLAPSED_QUERY,
  SPLIT_CHAT_QUERY,
} from "../-frame/breakpoints";
import { useSidebarCollapsed } from "../-frame/sidebarState";
import { useMediaQuery } from "./useMediaQuery";

export function useSplitChat(): boolean {
  const collapsed = useSidebarCollapsed();
  const wide = useMediaQuery(
    collapsed ? SPLIT_CHAT_COLLAPSED_QUERY : SPLIT_CHAT_QUERY,
  );
  const browserOpen = useBrowserOpen();
  return wide && !browserOpen;
}
