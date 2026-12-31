import type { Cradle } from "@/server/cradle";
import type { PushOutcome } from "@/server/services/GmailPushService";

export const PUSH_BODY_MAX_BYTES = 64 * 1024;
const STATUS = {
  accepted: 204,
  unknown: 404,
  rejected: 401,
  unavailable: 503,
} satisfies Record<PushOutcome, number>;

export async function gmailPushResponse({
  request,
  cradle,
  connectionId,
}: {
  request: Request;
  cradle: Pick<Cradle, "gmailPush">;
  connectionId: string;
}): Promise<Response> {
  const outcome = await cradle.gmailPush.authenticate(
    connectionId,
    request.headers.get("authorization"),
  );
  if (outcome !== "accepted") return empty(STATUS[outcome]);
  const body = await readLimited(request.body);
  if (body === undefined) return empty(413);
  cradle.gmailPush.receive(connectionId, body);
  return empty(STATUS.accepted);
}

export async function readLimited(
  body: AsyncIterable<Uint8Array> | null,
): Promise<string | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    size += chunk.byteLength;
    if (size > PUSH_BODY_MAX_BYTES) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function empty(status: number): Response {
  return new Response(null, {
    status,
    headers: { "cache-control": "no-store" },
  });
}
