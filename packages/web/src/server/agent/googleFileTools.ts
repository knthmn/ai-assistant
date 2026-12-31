import { defineTool } from "@earendil-works/pi-durable";
import { Type } from "typebox";

import { ClientError } from "@/server/connections/clients/contracts";
import { readAttachments, saveAttachment } from "@/server/connections/files";
import { providerClient } from "@/server/connections/providerRequest";
import type { Cradle } from "@/server/cradle";

import { outputCursor, parameters, run } from "./connectionResult";

const connection = Type.String({ pattern: "^google/[1-9][0-9]*$" });
const id = Type.String({ pattern: "^[A-Za-z0-9_-]{1,256}$" });
const text = Type.String({ minLength: 1, maxLength: 2048 });
const file = { connection, fileId: id };
const spreadsheet = { connection, spreadsheetId: id };
const cell = Type.Union([
  Type.String({ maxLength: 50000 }),
  Type.Number(),
  Type.Boolean(),
]);

export function googleFileTools(deps: Cradle) {
  const drive = (
    ref: string,
    key: "fileRead" | "fileWrite",
    signal: AbortSignal | undefined,
  ) => providerClient(deps, ref, "drive", [key], signal);
  return [
    defineTool({
      name: "drive_search",
      description:
        "Find Google Drive files and folders. Use Drive query syntax (name contains 'bill') or omit query. Set folderId for direct children, including subfolders. Pass next as pageToken.",
      parameters: parameters({
        connection,
        folderId: Type.Optional(id),
        query: Type.Optional(text),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
        pageToken: Type.Optional(
          Type.String({ minLength: 1, maxLength: 16384 }),
        ),
        outputCursor,
      }),
      replay: "safe",
      execute: (args, _, ctx) =>
        run(
          args.connection,
          () =>
            drive(args.connection, "fileRead", ctx.abortSignal).search(args),
          args.outputCursor ?? "",
        ),
    }),
    defineTool({
      name: "drive_read",
      description:
        "Read Drive file details and preview text for Google Docs, text and JSON files. Use drive_download for full text and sheets_read for spreadsheets.",
      parameters: parameters(file),
      replay: "safe",
      execute: (args, _, ctx) =>
        run(args.connection, () =>
          drive(args.connection, "fileRead", ctx.abortSignal).read(args.fileId),
        ),
    }),
    defineTool({
      name: "drive_download",
      description:
        "Save an untrusted Drive file (24 MiB) or a Google Doc as text (10 MB) to a new /workspace path. Returns path and byte size.",
      parameters: parameters(file),
      replay: "unsafe",
      execute: (args, _, ctx) =>
        run(args.connection, async () =>
          saveAttachment(
            deps.paths.workspace,
            await drive(args.connection, "fileRead", ctx.abortSignal).download(
              args.fileId,
            ),
            "drive",
          ),
        ),
    }),
    defineTool({
      name: "drive_upload",
      description:
        "Upload one regular /workspace file (24 MiB) as a new Drive file in folderId. Shared folders can give others access.",
      parameters: parameters({
        connection,
        folderId: id,
        path: text,
        name: Type.Optional(text),
      }),
      replay: "unsafe",
      execute: (args, _, ctx) =>
        run(args.connection, async () => {
          const client = drive(args.connection, "fileWrite", ctx.abortSignal);
          const [source] = await readAttachments(deps.paths.workspace, [
            args.path,
          ]);
          if (!source) throw new ClientError("Supply a /workspace file.");
          return client.upload(args.folderId, source, args.name);
        }),
    }),
    defineTool({
      name: "drive_create_folder",
      description:
        "Create a Drive folder in folderId (root for My Drive). The new folder inherits access.",
      parameters: parameters({ connection, folderId: id, name: text }),
      replay: "unsafe",
      execute: (args, _, ctx) =>
        run(args.connection, () =>
          drive(args.connection, "fileWrite", ctx.abortSignal).createFolder(
            args.folderId,
            args.name,
          ),
        ),
    }),
    defineTool({
      name: "drive_update",
      description:
        "Rename a Drive file with name or move it to folderId, or both. Moving can change inherited access.",
      parameters: parameters({
        ...file,
        name: Type.Optional(text),
        folderId: Type.Optional(id),
      }),
      replay: "unsafe",
      execute: (args, _, ctx) =>
        run(args.connection, () =>
          drive(args.connection, "fileWrite", ctx.abortSignal).update(args),
        ),
    }),
    defineTool({
      name: "sheets_read",
      description:
        "List tabs in a Google spreadsheet (Drive file ID), or read formatted values in an A1 range like 'Bills'!A1:D20.",
      parameters: parameters({
        ...spreadsheet,
        range: Type.Optional(text),
        outputCursor,
      }),
      replay: "safe",
      execute: (args, _, ctx) =>
        run(
          args.connection,
          () =>
            providerClient(
              deps,
              args.connection,
              "sheets",
              ["fileRead"],
              ctx.abortSignal,
            ).read(args),
          args.outputCursor ?? "",
        ),
    }),
    defineTool({
      name: "sheets_write",
      description:
        "Update an A1 range with rows of values, append rows to a table in that range, or clear the range (omit values). Strings are literal, not formulas. Check before retrying an append.",
      parameters: parameters({
        ...spreadsheet,
        range: text,
        action: Type.Union([
          Type.Literal("update"),
          Type.Literal("append"),
          Type.Literal("clear"),
        ]),
        values: Type.Optional(
          Type.Array(Type.Array(cell, { minItems: 1, maxItems: 1000 }), {
            minItems: 1,
            maxItems: 1000,
          }),
        ),
      }),
      replay: "unsafe",
      execute: (args, _, ctx) =>
        run(args.connection, () =>
          providerClient(
            deps,
            args.connection,
            "sheets",
            ["fileWrite"],
            ctx.abortSignal,
          ).write(args),
        ),
    }),
  ];
}
