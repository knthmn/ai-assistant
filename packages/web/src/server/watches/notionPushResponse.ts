import type { NotionPushService } from "@/server/services/NotionPushService";

const maxBytes = 1024 * 1024;
export async function notionPushResponse(
  request: Request,
  address: string,
  service: NotionPushService,
): Promise<Response> {
  const respond = (status: number) =>
    new Response(null, { status, headers: { "cache-control": "no-store" } });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of request.body ?? []) {
      size += chunk.byteLength;
      if (size > maxBytes) return respond(413);
      chunks.push(chunk);
    }
    return respond(
      service.receive(
        address,
        Buffer.concat(chunks),
        request.headers.get("X-Notion-Signature"),
      ),
    );
  } catch {
    return respond(503);
  }
}
