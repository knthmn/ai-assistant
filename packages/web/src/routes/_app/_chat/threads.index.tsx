import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { chatTitle } from "../-chat/chatTitle";
import { ThreadsPanel } from "../-chat/ThreadsPanel";

export const Route = createFileRoute("/_app/_chat/threads/")({
  head: ({ match }) => ({
    meta: [{ title: chatTitle(match.search, msg`Threads · AI Assistant`) }],
  }),
  component: ThreadsPanel,
});
