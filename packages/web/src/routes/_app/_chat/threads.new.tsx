import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { ChatPane } from "../-chat/ChatPane";
import { chatTitle } from "../-chat/chatTitle";

const NEW_VIEW = { kind: "new" } as const;

export const Route = createFileRoute("/_app/_chat/threads/new")({
  head: ({ match }) => ({
    meta: [{ title: chatTitle(match.search, msg`New thread · AI Assistant`) }],
  }),
  component: NewThreadPanel,
});

function NewThreadPanel() {
  return <ChatPane view={NEW_VIEW} />;
}
