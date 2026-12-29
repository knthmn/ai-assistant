import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { chatTitle } from "../-chat/chatTitle";
import { MediaBrowserSearch } from "../-chat/mediaBrowser";
import { MediaPanel } from "../-chat/MediaPanel";

export const Route = createFileRoute("/_app/_chat/media")({
  head: ({ match }) => ({
    meta: [
      {
        title: chatTitle(
          match.search,
          msg`Media, links and docs · AI Assistant`,
        ),
      },
    ],
  }),
  validateSearch: MediaBrowserSearch,
  component: MediaPanel,
});
