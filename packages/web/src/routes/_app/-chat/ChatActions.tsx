import { useLingui } from "@lingui/react/macro";
import { EllipsisIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Menu, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { MAIN_THREAD } from "@/definitions/thread.defn";

import { MediaMenuItem } from "./MediaMenuItem";

export function ChatActions() {
  const { t } = useLingui();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-touch"
            aria-label={t`Chat actions`}
          />
        }
      >
        <EllipsisIcon aria-hidden className="size-5" />
      </MenuTrigger>
      <MenuPopup>
        <MediaMenuItem scope={MAIN_THREAD} />
      </MenuPopup>
    </Menu>
  );
}
