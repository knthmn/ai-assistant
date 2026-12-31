import * as z from "zod";

import { ClientError, type ProviderRequest } from "./contracts";
import { googleApi, segment } from "./googleApi";

const tabs = z.object({
  sheets: z.array(
    z.object({
      properties: z.object({ sheetId: z.number(), title: z.string() }),
    }),
  ),
});
const cell = z.union([z.string(), z.number(), z.boolean()]);
const contents = z.object({
  range: z.string(),
  values: z.array(z.array(cell)).default([]),
});
const count = z.object({
  updatedCells: z.number().default(0),
  updatedRows: z.number().default(0),
});
type Target = { spreadsheetId: string; range: string };
function valuesPath({ spreadsheetId, range }: Target) {
  if (!range.trim() || range === "." || range === "..")
    throw new ClientError("Supply an A1 range.");
  return `/${segment(spreadsheetId)}/values/${encodeURIComponent(range)}`;
}
export function createGoogleSheets(request: ProviderRequest) {
  const call = googleApi(
    request,
    "https://sheets.googleapis.com/v4/spreadsheets",
  );
  return {
    async read({
      spreadsheetId,
      range,
    }: {
      spreadsheetId: string;
      range?: string;
    }) {
      if (range !== undefined)
        return call(valuesPath({ spreadsheetId, range }), contents);
      const result = await call(`/${segment(spreadsheetId)}`, tabs, {
        query: { fields: "sheets(properties(sheetId,title))" },
      });
      return { tabs: result.sheets.map((sheet) => sheet.properties) };
    },
    async write(
      input: Target & {
        action: "update" | "append" | "clear";
        values?: z.output<typeof cell>[][];
      },
    ) {
      const path = valuesPath(input);
      if (input.action === "clear") {
        if (input.values !== undefined)
          throw new ClientError("Omit values when clearing cells.");
        await call(`${path}:clear`, z.object({ clearedRange: z.string() }), {
          method: "POST",
          body: {},
        });
        return { cleared: true };
      }
      if (!input.values?.length || input.values.some((row) => !row.length))
        throw new ClientError("Supply non-empty rows of cell values.");
      const options = {
        query: { valueInputOption: "RAW" },
        body: { majorDimension: "ROWS", values: input.values },
      };
      if (input.action === "append") {
        const result = await call(
          `${path}:append`,
          z.object({ updates: count }),
          {
            ...options,
            method: "POST",
            query: { ...options.query, insertDataOption: "INSERT_ROWS" },
          },
        );
        return result.updates;
      }
      if (input.action !== "update")
        throw new ClientError("Choose update, append or clear.");
      return call(path, count, { ...options, method: "PUT" });
    },
  };
}
