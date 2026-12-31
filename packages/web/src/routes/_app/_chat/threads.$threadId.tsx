import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

import { ChatPane } from "../-chat/ChatPane";
import { chatTitle } from "../-chat/chatTitle";

export const Route = createFileRoute("/_app/_chat/threads/$threadId")({
  head: ({ match }) => ({
    meta: [{ title: chatTitle(match.search, msg`Thread · AI Assistant`) }],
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
