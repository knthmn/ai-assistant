import { useBrowserOpen } from "../-browser/browserPanelState";
import { SPLIT_CHAT_QUERY } from "../-frame/breakpoints";
import { useMediaQuery } from "./useMediaQuery";

export function useSplitChat(): boolean {
  const wide = useMediaQuery(SPLIT_CHAT_QUERY);
  const browserOpen = useBrowserOpen();
  return wide && !browserOpen;
}
