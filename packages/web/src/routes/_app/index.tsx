import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

import { getI18n } from "@/lib/lingui";

import { ChatPage } from "./-chat/ChatPage";

export const Route = createFileRoute("/_app/")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Chat · AI Assistant`) }],
  }),
  validateSearch: z.object({ message: z.uuid().toLowerCase().optional() }),
  component: ChatPage,
});
