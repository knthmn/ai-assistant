import { createFileRoute } from "@tanstack/react-router";

import { thumbnailResponse } from "@/server/uploads/downloadResponse";
import type { AppStartContext } from "@/start";

function handle({
  request,
  params,
  context,
}: {
  request: Request;
  params: { attachmentId: string };
  context: AppStartContext;
}) {
  return thumbnailResponse({
    request,
    cradle: context.container.cradle,
    attachmentId: params.attachmentId,
  });
}

export const Route = createFileRoute("/api/files/$attachmentId/thumbnail")({
  server: {
    handlers: {
      HEAD: handle,
      GET: handle,
    },
  },
});
