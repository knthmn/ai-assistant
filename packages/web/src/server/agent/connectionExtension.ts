import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { Type } from "typebox";

import type { Permission } from "@/definitions/connection.defn";
import {
  ClientError,
  maxAttachmentCount,
  type CalendarTarget,
  type MailInput,
} from "@/server/connections/clients/contracts";
import { directFileLimit } from "@/server/connections/clients/outlookApi";
import { readAttachments, saveAttachment } from "@/server/connections/files";
import {
  authorize,
  providerClient,
} from "@/server/connections/providerRequest";
import type { Cradle } from "@/server/cradle";

import { outputCursor, parameters, run } from "./connectionResult";
import { googleFileTools } from "./googleFileTools";
import { notionTools } from "./notionTools";

const id = Type.String({ minLength: 1, maxLength: 2048 });
const connection = Type.String({ pattern: "^(google|outlook)/[1-9][0-9]*$" });
const page = {
  outputCursor,
  pageToken: Type.Optional(Type.String({ minLength: 1, maxLength: 16384 })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
};
const list = Type.Array(id, { maxItems: 100 });
const message = {
  to: Type.Optional(list),
  cc: Type.Optional(list),
  bcc: Type.Optional(list),
  subject: Type.Optional(id),
  body: Type.Optional(Type.String({ maxLength: 500000 })),
  replyTo: Type.Optional(id),
  files: Type.Optional(Type.Array(id, { maxItems: maxAttachmentCount })),
};
const series = Type.Optional(
  Type.Boolean({
    description:
      "Required for repeating events. True for the whole series or false for the given occurrence.",
  }),
);
const target = { connection, calendar: id, eventId: id, series };
const range = { start: Type.Optional(id), end: Type.Optional(id) };
export function createConnectionExtension(deps: Cradle) {
  function mail(
    ref: string,
    permissions: Permission[],
    signal: AbortSignal | undefined,
  ) {
    return providerClient(deps, ref, "mail", permissions, signal);
  }
  function calendar(
    ref: string,
    permissions: Permission[],
    signal: AbortSignal | undefined,
  ) {
    return providerClient(deps, ref, "calendar", permissions, signal);
  }
  function before(
    input: CalendarTarget & { connection: string },
    signal: AbortSignal | undefined,
    respond = false,
  ) {
    const permissions: Permission[] = respond ? ["write", "send"] : ["write"];
    const { account } = authorize(
      deps,
      input.connection,
      "calendar",
      permissions,
    );
    return calendar(input.connection, permissions, signal).check(
      input,
      account.name,
      respond ? "respond" : "change",
    );
  }
  async function compose(
    input: Omit<MailInput, "files" | "body"> & {
      files?: string[];
      body?: string;
    },
  ) {
    if (input.body === undefined)
      throw new ClientError("Supply the message body, even if empty.");
    return {
      ...input,
      body: input.body,
      files: await readAttachments(deps.paths.workspace, input.files ?? []),
    };
  }
  return defineExtension({
    name: "connections",
    tools: [
      defineTool({
        name: "list_connections",
        description:
          'List built-in account references, names, switches, missing services and status. Always specify connection. For commands, bind an enabled account in bash secrets as {"TOKEN":"connection:notion/1"}, using its reference. Check unknown results after interruption before retrying changes.',
        parameters: parameters({ outputCursor }),
        replay: "safe",
        execute: (args) =>
          run(
            "Settings",
            () =>
              deps.connections
                .list()
                .connections.map(
                  ({
                    ref,
                    name,
                    provider,
                    account,
                    access,
                    missing,
                    status,
                    secretExpires,
                  }) => ({
                    ref,
                    name,
                    provider,
                    account,
                    access,
                    missing,
                    status,
                    secretExpires,
                  }),
                ),
            args.outputCursor ?? "",
          ),
      }),
      defineTool({
        name: "mail_search",
        description:
          "Use Gmail or Outlook syntax (Outlook: from:sam subject:invoice, up to 1,000 results). Set labels to list labels or folders. Outlook text search can miss Junk and Deleted. Use folder:junkemail, folder:deleteditems or folder:<id> alone to list without text filtering. Use next as pageToken.",
        parameters: parameters({
          connection,
          ...page,
          query: Type.Optional(id),
          labels: Type.Optional(Type.Boolean()),
        }),
        replay: "safe",
        execute: (args, _, ctx) =>
          run(
            args.connection,
            () => mail(args.connection, ["read"], ctx.abortSignal).search(args),
            args.outputCursor ?? "",
          ),
      }),
      defineTool({
        name: "mail_read",
        description:
          "Read a message or its entire thread, including attachment IDs and sizes.",
        parameters: parameters({
          connection,
          messageId: id,
          thread: Type.Optional(Type.Boolean()),
          outputCursor,
        }),
        replay: "safe",
        execute: (args, _, ctx) =>
          run(
            args.connection,
            () => mail(args.connection, ["read"], ctx.abortSignal).read(args),
            args.outputCursor ?? "",
          ),
      }),
      defineTool({
        name: "mail_download",
        description:
          "Download one untrusted attachment into /workspace, up to 24 MiB. Returns path and size in bytes. Never opens files.",
        parameters: parameters({
          connection,
          messageId: id,
          attachmentId: id,
        }),
        replay: "unsafe",
        execute: (args, _, ctx) =>
          run(args.connection, async () =>
            saveAttachment(
              deps.paths.workspace,
              await mail(args.connection, ["read"], ctx.abortSignal).download(
                args,
              ),
            ),
          ),
      }),
      defineTool({
        name: "mail_draft",
        description:
          "Create or fully replace a draft (draftId). Provide a body, bare addresses or replyTo message ID, and optional /workspace files (24 MiB total). To delete, supply only draftId and delete:true. Never sends.",
        parameters: parameters({
          connection,
          draftId: Type.Optional(id),
          delete: Type.Optional(Type.Boolean()),
          ...message,
        }),
        replay: "unsafe",
        execute: (
          { connection, draftId, delete: remove, ...message },
          _,
          ctx,
        ) =>
          run(connection, async () => {
            const client = mail(
              connection,
              message.replyTo ? ["write", "read"] : ["write"],
              ctx.abortSignal,
            );
            if (remove) {
              if (!draftId || Object.keys(message).length)
                throw new ClientError("Supply only draftId to delete.");
              return client.draft({ draftId });
            }
            return client.draft({
              ...(draftId ? { draftId } : {}),
              message: await compose(message),
            });
          }),
      }),
      defineTool({
        name: "mail_organize",
        description:
          "Change message labels. Remove INBOX to archive, UNREAD to mark read. On Outlook add folder:<id> to move or add/remove category:<name>.",
        parameters: parameters({
          connection,
          messageId: id,
          add: Type.Optional(list),
          remove: Type.Optional(list),
        }),
        replay: "unsafe",
        execute: (args, _, ctx) =>
          run(args.connection, () =>
            mail(args.connection, ["write"], ctx.abortSignal).organize(args),
          ),
      }),
      defineTool({
        name: "mail_send",
        description:
          "Send a message now. Supply a body, bare addresses or replyTo message ID, and optional /workspace files (24 MiB total). Alternatively supply only draftId to send a saved draft. Drafts and Outlook attachments above 2 MiB also need Change. Outlook acceptance is not delivery.",
        parameters: parameters({
          connection,
          draftId: Type.Optional(id),
          ...message,
        }),
        replay: "unsafe",
        execute: ({ connection, draftId, ...message }, _, ctx) =>
          run(connection, async () => {
            if (draftId) {
              if (Object.keys(message).length)
                throw new ClientError(
                  "Supply only draftId when sending a saved draft.",
                );
              return mail(connection, ["write", "send"], ctx.abortSignal).send({
                draftId,
              });
            }
            const permissions: Permission[] = message.replyTo
              ? ["send", "read"]
              : ["send"];
            const { row } = authorize(deps, connection, "mail", permissions);
            const composed = await compose(message);
            if (
              row.connection?.provider === "outlook" &&
              composed.files.reduce(
                (sum, file) => sum + file.data.byteLength,
                0,
              ) > directFileLimit
            )
              permissions.push("write");
            return mail(connection, permissions, ctx.abortSignal).send(
              composed,
            );
          }),
      }),
      defineTool({
        name: "calendar_list",
        description:
          "List calendars. Supply calendar (e.g. primary) to list events by time or query, and eventId to read one (cancelled: true means deleted). Use RFC 3339 timestamps and next as pageToken. Outlook searches event titles, default next 30 days.",
        parameters: parameters({
          connection,
          ...page,
          outputCursor: Type.Optional(
            Type.String({
              pattern: "^[0-9]{1,9}:[a-f0-9]{24}(:[0-9]{13})?$",
              description:
                "Continue a long result using the returned outputCursor with the same arguments.",
            }),
          ),
          calendar: Type.Optional(id),
          eventId: Type.Optional(id),
          query: Type.Optional(id),
          ...range,
        }),
        replay: "safe",
        execute: (args, _, ctx) => {
          const implicit =
            args.connection.startsWith("outlook/") &&
            args.calendar &&
            !args.eventId &&
            !args.pageToken &&
            !args.start &&
            !args.end;
          const [offset, hash, minute] = args.outputCursor?.split(":") ?? [];
          const since = minute
            ? Number(minute)
            : Math.floor(Date.now() / 60000) * 60000;
          return run(
            args.connection,
            () =>
              calendar(args.connection, ["read"], ctx.abortSignal).list(
                implicit
                  ? { ...args, start: new Date(since).toISOString() }
                  : args,
              ),
            offset && hash ? `${offset}:${hash}` : "",
            implicit ? `:${String(since)}` : "",
          );
        },
      }),
      defineTool({
        name: "calendar_availability",
        description:
          "List busy times for calendars or people between RFC 3339 timestamps. Unavailable means unknown, not free. Personal Outlook accounts cannot check other people.",
        parameters: parameters({
          connection,
          outputCursor,
          calendars: Type.Array(id, { minItems: 1, maxItems: 50 }),
          start: id,
          end: id,
        }),
        replay: "safe",
        execute: (args, _, ctx) =>
          run(
            args.connection,
            () =>
              calendar(args.connection, ["read"], ctx.abortSignal).availability(
                args,
              ),
            args.outputCursor ?? "",
          ),
      }),
      defineTool({
        name: "calendar_save",
        description:
          "Create (title, start and exclusive end required) or update an event. Cannot create repeating events or change how they repeat. Times use RFC 3339, all-day dates YYYY-MM-DD. guests replaces other people, preserving rooms and the account. Send is required for current or new guests; notifies them all; Outlook may notify guests automatically.",
        parameters: parameters({
          ...target,
          eventId: Type.Optional(id),
          title: Type.Optional(id),
          description: Type.Optional(Type.String()),
          location: Type.Optional(Type.String()),
          ...range,
          guests: Type.Optional(list),
        }),
        replay: "unsafe",
        execute: (
          { connection, calendar: cal, eventId, series, ...changes },
          _,
          ctx,
        ) =>
          run(connection, async () => {
            const previous = eventId
              ? await before(
                  {
                    connection,
                    calendar: cal,
                    eventId,
                    ...(series === undefined ? {} : { series }),
                  },
                  ctx.abortSignal,
                )
              : undefined;
            const { account } = authorize(deps, connection, "calendar", [
              "write",
            ]);
            if (previous?.outlook?.isOrganizer === false)
              throw new ClientError(
                "Only the organizer can change this event. Use calendar_respond to answer the invitation.",
              );
            if (changes.guests)
              changes.guests = changes.guests.filter(
                (g) => g.toLowerCase() !== account.name.toLowerCase(),
              );
            const notify = previous?.guests.length || changes.guests?.length;
            return calendar(
              connection,
              notify ? ["write", "send"] : ["write"],
              ctx.abortSignal,
            ).save(cal, changes, previous);
          }),
      }),
      defineTool({
        name: "calendar_delete",
        description:
          "Delete an event. Requires Send if guests are present and can email them.",
        parameters: parameters(target),
        replay: "unsafe",
        execute: (args, _, ctx) =>
          run(args.connection, async () => {
            const previous = await before(args, ctx.abortSignal);
            return calendar(
              args.connection,
              previous.guests.length ? ["write", "send"] : ["write"],
              ctx.abortSignal,
            ).delete(args.calendar, previous);
          }),
      }),
      defineTool({
        name: "calendar_respond",
        description:
          "Respond to an invitation and report the organizer if known. Requires Change and Send.",
        parameters: parameters({
          ...target,
          response: Type.Union([
            Type.Literal("accepted"),
            Type.Literal("declined"),
            Type.Literal("tentative"),
          ]),
        }),
        replay: "unsafe",
        execute: (args, _, ctx) =>
          run(args.connection, async () => {
            const previous = await before(args, ctx.abortSignal, true);
            return calendar(
              args.connection,
              ["write", "send"],
              ctx.abortSignal,
            ).respond(args.calendar, previous, args.response);
          }),
      }),
      ...notionTools(deps),
      ...googleFileTools(deps),
    ],
  });
}
