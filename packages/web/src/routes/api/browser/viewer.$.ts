import { createFileRoute } from "@tanstack/react-router";

import { viewerFileResponse } from "@/server/browser/viewerFiles";
import type { AppStartContext } from "@/start";

function handle({
  request,
  params,
  context,
}: {
  request: Request;
  params: { _splat?: string };
  context: AppStartContext;
}) {
  return viewerFileResponse({
    request,
    cradle: context.container.cradle,
    path: params._splat ?? "",
  });
}

export const Route = createFileRoute("/api/browser/viewer/$")({
  server: {
    handlers: {
      HEAD: handle,
      GET: handle,
    },
  },
});
