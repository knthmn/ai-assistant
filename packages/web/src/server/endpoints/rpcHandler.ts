import { ORPCError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import {
  ResponseHeadersPlugin,
  SimpleCsrfProtectionHandlerPlugin,
} from "@orpc/server/plugins";

import {
  FILE_MAX_BYTES,
  FILES_PER_MESSAGE_MAX,
} from "@/definitions/attachment.defn";
import type { Cradle } from "@/server/cradle";
import { appRouter } from "@/server/endpoints/router";

export const MAX_REQUEST_BYTES =
  FILES_PER_MESSAGE_MAX * FILE_MAX_BYTES + 1024 * 1024;

const handler = new RPCHandler(appRouter, {
  plugins: [
    new SimpleCsrfProtectionHandlerPlugin(),
    new ResponseHeadersPlugin(),
  ],
});

export async function handleRpcRequest(
  request: Request,
  context: { headers: Headers; cradle: Cradle },
  maxBodySize = MAX_REQUEST_BYTES,
): Promise<Response> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (!Number.isFinite(declared) || declared > maxBodySize) {
    return new Response("Payload too large", { status: 413 });
  }
  const { response } = await handler.handle(limitBody(request, maxBodySize), {
    prefix: "/api/rpc",
    context,
  });
  return response ?? new Response("Not found", { status: 404 });
}

function limitBody(request: Request, maxBodySize: number): Request {
  if (request.body === null) return request;
  let size = 0;
  const body = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > maxBodySize) {
          controller.error(new ORPCError("PAYLOAD_TOO_LARGE"));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body,
    signal: request.signal,
    duplex: "half",
  } as RequestInit);
}
