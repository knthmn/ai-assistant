import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { MediaBrowserSearch } from "../-chat/mediaBrowser";
import { MediaPanel } from "../-chat/MediaPanel";

export const Route = createFileRoute("/_app/_chat/media")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Media, links and docs · AI Assistant`) }],
  }),
  validateSearch: MediaBrowserSearch,
  component: MediaPanel,
});
