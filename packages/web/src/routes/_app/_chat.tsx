import { msg } from "@lingui/core/macro";
import { createFileRoute, retainSearchParams } from "@tanstack/react-router";
import * as z from "zod";

import { getI18n } from "@/lib/lingui";

import { browserStaysBesideChat } from "./-browser/browserPanelState";
import { ChatLayout } from "./-chat/ChatLayout";
import { MEDIA_FROM_LIST } from "./-chat/mediaViewerControls";

export const Route = createFileRoute("/_app/_chat")({
  head: ({ match }) => ({
    meta: [
      {
        title: getI18n()._(
          match.search.browser === true
            ? msg`Browser · AI Assistant`
            : msg`Chat · AI Assistant`,
        ),
      },
    ],
  }),
  validateSearch: z.object({
    media: z.uuid().toLowerCase().optional(),
    browser: z.literal(true).optional().catch(undefined),
    mediaFrom: z.literal(MEDIA_FROM_LIST).optional().catch(undefined),
  }),
  search: {
    middlewares: [
      (context) =>
        browserStaysBesideChat()
          ? retainSearchParams<typeof context.search>(["browser"])(context)
          : context.next(context.search),
    ],
  },
  component: ChatLayout,
});
