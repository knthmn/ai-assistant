import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

import { getI18n } from "@/lib/lingui";

import { ChatLayout } from "./-chat/ChatLayout";
import { MEDIA_FROM_LIST } from "./-chat/mediaViewerControls";

export const Route = createFileRoute("/_app/_chat")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Chat · AI Assistant`) }],
  }),
  validateSearch: z.object({
    media: z.uuid().toLowerCase().optional(),
    mediaFrom: z.literal(MEDIA_FROM_LIST).optional().catch(undefined),
  }),
  component: ChatLayout,
});
