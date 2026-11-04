import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { ImagesIcon } from "lucide-react";

import { MenuItem } from "@/components/ui/menu";
import type { ThreadRef } from "@/definitions/thread.defn";

export function MediaMenuItem({ scope }: { scope: ThreadRef }) {
  return (
    <MenuItem render={<Link to="/media" search={{ scope, tab: "media" }} />}>
      <ImagesIcon aria-hidden />
      <Trans>Media, links and docs</Trans>
    </MenuItem>
  );
}
