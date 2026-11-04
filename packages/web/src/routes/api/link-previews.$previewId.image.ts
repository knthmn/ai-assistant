import { createFileRoute } from "@tanstack/react-router";

import { linkPreviewImageResponse } from "@/server/linkPreviews/imageResponse";
import type { AppStartContext } from "@/start";

function handle({
  request,
  params,
  context,
}: {
  request: Request;
  params: { previewId: string };
  context: AppStartContext;
}) {
  return linkPreviewImageResponse({
    request,
    cradle: context.container.cradle,
    previewId: params.previewId,
  });
}

export const Route = createFileRoute("/api/link-previews/$previewId/image")({
  server: {
    handlers: {
      HEAD: handle,
      GET: handle,
    },
  },
});
