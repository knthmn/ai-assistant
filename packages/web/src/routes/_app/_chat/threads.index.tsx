import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { ThreadsPanel } from "../-chat/ThreadsPanel";

export const Route = createFileRoute("/_app/_chat/threads/")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Threads · AI Assistant`) }],
  }),
  component: ThreadsPanel,
});
