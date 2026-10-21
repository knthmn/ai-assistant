import { createFileRoute } from "@tanstack/react-router";

import { downloadResponse } from "@/server/uploads/downloadResponse";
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
  return downloadResponse({
    request,
    cradle: context.container.cradle,
    attachmentId: params.attachmentId,
  });
}

export const Route = createFileRoute("/api/files/$attachmentId")({
  server: {
    handlers: {
      HEAD: handle,
      GET: handle,
    },
  },
});
