import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { ChatPane } from "../-chat/ChatPane";

const NEW_VIEW = { kind: "new" } as const;

export const Route = createFileRoute("/_app/_chat/threads/new")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`New thread · AI Assistant`) }],
  }),
  component: NewThreadPanel,
});

function NewThreadPanel() {
  return <ChatPane view={NEW_VIEW} />;
}
