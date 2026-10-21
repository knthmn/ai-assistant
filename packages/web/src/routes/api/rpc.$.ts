import { createFileRoute } from "@tanstack/react-router";
import { getRequestHeaders } from "@tanstack/react-start/server";

import { handleRpcRequest } from "@/server/endpoints/rpcHandler";
import type { AppStartContext } from "@/start";

function handle({
  request,
  context,
}: {
  request: Request;
  context: AppStartContext;
}) {
  return handleRpcRequest(request, {
    headers: getRequestHeaders(),
    cradle: context.container.cradle,
  });
}

export const Route = createFileRoute("/api/rpc/$")({
  server: {
    handlers: {
      HEAD: handle,
      GET: handle,
      POST: handle,
      PUT: handle,
      PATCH: handle,
      DELETE: handle,
    },
  },
});
