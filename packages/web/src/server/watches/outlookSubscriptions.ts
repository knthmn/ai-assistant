import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { eq } from "drizzle-orm";
import * as z from "zod";

import {
  ClientError,
  type ProviderRequest,
} from "@/server/connections/clients/contracts";
import { graphRoot, segment } from "@/server/connections/clients/outlookApi";
import type { Cradle } from "@/server/cradle";
import { outlookSubscriptionTable as subscriptions } from "@/server/database/watch.schema";

import { readLimited } from "./gmailPushResponse";
import { updateSource, type WatchRow } from "./store";

const day = 24 * 60 * 60 * 1000;
const base = new URL("/v1.0/subscriptions", graphRoot).href;
const Subscription = z.object({
  id: z.string().min(1),
  expirationDateTime: z.iso.datetime({ offset: true }),
});
type Row = typeof subscriptions.$inferSelect;
function digest(state: string) {
  return createHash("sha256").update(state).digest();
}

function subscriptionApi(request: ProviderRequest, signal: AbortSignal) {
  return async (
    method: "POST" | "PATCH" | "DELETE",
    row?: Row,
    body?: Record<string, string>,
  ) => {
    try {
      const result = await request({
        method,
        url: row ? `${base}/${segment(row.id)}` : base,
        headers: {
          "Content-Type": "application/json",
          Prefer: 'IdType="ImmutableId"',
        },
        ...(method === "DELETE"
          ? {}
          : {
              body: JSON.stringify({
                ...body,
                expirationDateTime: new Date(
                  Date.now() + 6 * day,
                ).toISOString(),
              }),
            }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if (method === "DELETE") return null;
      const saved = Subscription.parse(await result.json());
      const expiresAt = new Date(saved.expirationDateTime);
      return {
        id: saved.id,
        expiresAt,
        renewAt: new Date(
          Math.min(Date.now() + day, expiresAt.getTime() - 3600000),
        ),
      };
    } catch (error) {
      if (
        row &&
        error instanceof ClientError &&
        (error.status === 404 || error.status === 410)
      )
        return null;
      throw error;
    }
  };
}

async function parallelFolders<T>(items: T[], run: (item: T) => Promise<void>) {
  const pending = items.values();
  const work = async () => {
    for (const item of pending) await run(item);
  };
  await Promise.all(Array.from({ length: Math.min(items.length, 3) }, work));
}

export async function syncOutlookSubscriptions(
  { database, appOrigin }: Pick<Cradle, "database" | "appOrigin">,
  request: ProviderRequest,
  integrationId: string,
  watches: WatchRow[],
  signal: AbortSignal,
) {
  const endpoint = new URL(`/api/webhooks/outlook/${integrationId}`, appOrigin);
  const wanted = new Set(
    watches.flatMap((w) =>
      "folders" in w.filters
        ? w.filters.folders
            .filter((folder) => !folder.missing)
            .map((folder) => folder.id)
        : [],
    ),
  );
  const current = database
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.integrationId, integrationId))
    .all();
  const api = subscriptionApi(request, signal);
  let delayed = false;
  await parallelFolders(current, async (row) => {
    signal.throwIfAborted();
    const keep = wanted.has(row.folder);
    try {
      if (row.expiresAt.getTime() > Date.now()) {
        if (!keep || row.replace || row.endpoint !== endpoint.href)
          await api("DELETE", row);
        else {
          if (row.renewAt.getTime() > Date.now()) {
            wanted.delete(row.folder);
            return;
          }
          const renewed = await api("PATCH", row);
          if (renewed) {
            database
              .update(subscriptions)
              .set(renewed)
              .where(eq(subscriptions.id, row.id))
              .run();
            wanted.delete(row.folder);
            return;
          }
        }
      }
      database.delete(subscriptions).where(eq(subscriptions.id, row.id)).run();
    } catch {
      if (keep) delayed = true;
      wanted.delete(row.folder);
    }
  });
  await parallelFolders([...wanted], async (folder) => {
    signal.throwIfAborted();
    if (endpoint.protocol !== "https:") {
      delayed = true;
      return;
    }
    const clientState = randomBytes(32).toString("base64url");
    try {
      const saved = await api("POST", undefined, {
        changeType: "created",
        resource: `me/mailFolders/${segment(folder)}/messages`,
        notificationUrl: endpoint.href,
        lifecycleNotificationUrl: endpoint.href,
        clientState,
      });
      if (!saved) throw new ClientError("Missing subscription.");
      database
        .insert(subscriptions)
        .values({
          ...saved,
          integrationId,
          folder,
          endpoint: endpoint.href,
          replace: false,
          stateDigest: digest(clientState).toString("hex"),
        })
        .run();
    } catch {
      delayed = true;
    }
  });
  updateSource(database, integrationId, {
    pushProblem: delayed ? "outlook" : null,
  });
  return delayed;
}

const Envelope = z.object({
  value: z
    .array(
      z.object({
        subscriptionId: z.string(),
        clientState: z.string(),
        lifecycleEvent: z.string().optional(),
      }),
    )
    .nonempty(),
});
export async function outlookPushResponse({
  request,
  connectionId,
  cradle,
}: {
  request: Request;
  connectionId: string;
  cradle: Pick<Cradle, "database" | "watchCheck">;
}): Promise<Response> {
  const token = new URL(request.url).searchParams.get("validationToken");
  const reply = (status: number, body: string | null = null) =>
    new Response(body, {
      status,
      headers: {
        "cache-control": "no-store",
        "content-type": "text/plain; charset=utf-8",
        "x-content-type-options": "nosniff",
      },
    });
  if (token !== null)
    return token && token.length <= 4096 ? reply(200, token) : reply(400);
  const body = await readLimited(request.body);
  if (body === undefined) return reply(413);
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return reply(400);
  }
  const result = Envelope.safeParse(json);
  if (!result.success) return reply(400);
  const { database, watchCheck } = cradle;
  let accepted = false;
  let lifecycle = false;
  for (const notice of result.data.value) {
    const sub = database
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, notice.subscriptionId))
      .get();
    if (
      !sub ||
      sub.integrationId !== connectionId ||
      sub.expiresAt.getTime() <= Date.now() ||
      !timingSafeEqual(
        digest(notice.clientState),
        Buffer.from(sub.stateDigest, "hex"),
      )
    )
      continue;
    accepted = true;
    lifecycle ||= notice.lifecycleEvent !== undefined;
    if (notice.lifecycleEvent === "subscriptionRemoved")
      database.delete(subscriptions).where(eq(subscriptions.id, sub.id)).run();
    else if (
      notice.lifecycleEvent === "missed" ||
      notice.lifecycleEvent === "reauthorizationRequired"
    )
      database
        .update(subscriptions)
        .set({
          renewAt: new Date(0),
          ...(notice.lifecycleEvent === "missed" ? { replace: true } : {}),
        })
        .where(eq(subscriptions.id, sub.id))
        .run();
  }
  if (!accepted) return reply(401);
  watchCheck.notified(connectionId, lifecycle);
  return reply(202);
}
