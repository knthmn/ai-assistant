import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

import { getI18n } from "@/lib/lingui";

import { ChatPane } from "../-chat/ChatPane";

export const Route = createFileRoute("/_app/_chat/threads/$threadId")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Thread · AI Assistant`) }],
  }),
  params: {
    parse: ({ threadId }) => ({ threadId: threadId.toLowerCase() }),
  },
  validateSearch: z.object({ message: z.uuid().toLowerCase().optional() }),
  component: ThreadPanel,
});

function ThreadPanel() {
  const threadId = Route.useParams({ select: (params) => params.threadId });
  const message = Route.useSearch({ select: (search) => search.message });
  return (
    <ChatPane
      key={threadId}
      view={{ kind: "thread", id: threadId }}
      focusMessageId={message}
    />
  );
}
