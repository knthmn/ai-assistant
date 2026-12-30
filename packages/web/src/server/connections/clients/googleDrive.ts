import { lookup } from "mime-types";
import * as z from "zod";

import {
  ClientError,
  maxAttachmentBytes,
  type FileData,
  type Page,
  type ProviderRequest,
} from "./contracts";
import { googleApi, segment } from "./googleApi";

const root = "https://www.googleapis.com/drive/v3/files";
const uploads = "https://www.googleapis.com/upload/drive/v3/files";
const native = "application/vnd.google-apps.";
const docs = `${native}document`;
export const previewLength = 5000;
export const maxExportBytes = 10_000_000;
const id = z.object({ id: z.string().min(1) });
const parents = z.array(z.string()).default([]);
const file = id.extend({
  name: z.string(),
  mimeType: z.string(),
  parents,
  size: z.string().optional(),
  modifiedTime: z.string().optional(),
  webViewLink: z.string().optional(),
});
const fields = "id,name,mimeType,parents,size,modifiedTime,webViewLink";
const page = z.object({
  files: z.array(file),
  nextPageToken: z.string().optional(),
  incompleteSearch: z.boolean().optional(),
});
const writeQuery = { fields: "id", supportsAllDrives: "true" };

export function createGoogleDrive(request: ProviderRequest) {
  const call = googleApi(request, root);
  const metadata = (fileId: string) =>
    call(`/${segment(fileId)}`, file, { query: { ...writeQuery, fields } });
  async function content(item: z.output<typeof file>) {
    const doc = item.mimeType === docs;
    if (!doc && item.mimeType.startsWith(native))
      throw new ClientError(
        "Use sheets_read for spreadsheets or drive_search for folders. Only Google Docs can be exported as text.",
      );
    if (!doc && Number(item.size) > maxAttachmentBytes)
      throw new ClientError("File exceeds the 24 MiB download limit.");
    const suffix = doc
      ? "/export?mimeType=text%2Fplain"
      : "?alt=media&supportsAllDrives=true";
    const response = await request({
      url: `${root}/${segment(item.id)}${suffix}`,
      method: "GET",
      binary: true,
      binaryLimit: doc ? maxExportBytes : maxAttachmentBytes,
    });
    const data = new Uint8Array(await response.arrayBuffer());
    if (doc && data.length > maxExportBytes)
      throw new ClientError("Google Docs exports are limited to 10 MB.");
    if (!doc && item.size !== undefined && data.length !== Number(item.size))
      throw new ClientError(
        "File size changed. Check the file before downloading again.",
      );
    return data;
  }
  return {
    async search({
      query,
      folderId,
      limit,
      pageToken,
    }: Page & { query?: string; folderId?: string }) {
      const filters = ["trashed = false"];
      if (folderId)
        filters.push(
          `'${folderId.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}' in parents`,
        );
      if (query) filters.push(`(${query})`);
      const result = await call("", page, {
        query: {
          q: filters.join(" and "),
          pageSize: limit ?? 50,
          pageToken,
          fields: `nextPageToken,incompleteSearch,files(${fields})`,
          supportsAllDrives: "true",
          includeItemsFromAllDrives: "true",
          spaces: "drive",
        },
      });
      return {
        files: result.files,
        next: result.nextPageToken,
        incomplete: result.incompleteSearch,
      };
    },
    async read(fileId: string) {
      const item = await metadata(fileId);
      if (
        item.mimeType === docs ||
        item.mimeType.startsWith("text/") ||
        item.mimeType === "application/json"
      ) {
        const text = new TextDecoder().decode(await content(item));
        return text.length <= previewLength
          ? { ...item, text }
          : {
              ...item,
              preview: text.slice(0, previewLength).toWellFormed(),
              truncated: true,
            };
      }
      return item;
    },
    async download(fileId: string): Promise<FileData> {
      const item = await metadata(fileId);
      return {
        name: item.mimeType === docs ? `${item.name}.txt` : item.name,
        data: await content(item),
      };
    },
    async upload(folderId: string, source: FileData, name = source.name) {
      const mime = lookup(source.name) || "application/octet-stream";
      const query = new URLSearchParams({
        ...writeQuery,
        uploadType: "resumable",
      });
      const session = await request({
        url: `${uploads}?${query.toString()}`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Upload-Content-Type": mime,
          "X-Upload-Content-Length": String(source.data.byteLength),
        },
        body: JSON.stringify({ name, parents: [folderId] }),
      });
      const location = session.headers.get("Location");
      if (
        !location?.startsWith(`${uploads}?`) ||
        !new URL(location).searchParams.get("upload_id")
      )
        throw new ClientError(
          "Could not start a Drive upload. Check the connection and try again.",
        );
      const response = await request({
        url: location,
        method: "PUT",
        headers: { "Content-Type": mime },
        body: source.data,
      });
      return id.parse(await response.json());
    },
    createFolder(folderId: string, name: string) {
      return call("", id, {
        method: "POST",
        query: writeQuery,
        body: { name, parents: [folderId], mimeType: `${native}folder` },
      });
    },
    async update({
      fileId,
      folderId,
      name,
    }: {
      fileId: string;
      folderId?: string;
      name?: string;
    }) {
      if (!folderId && !name)
        throw new ClientError("Supply a new name or destination folderId.");
      const path = `/${segment(fileId)}`;
      const previous = folderId
        ? await call(path, z.object({ parents }), {
            query: { ...writeQuery, fields: "parents" },
          })
        : undefined;
      const moving = folderId && !previous?.parents.includes(folderId);
      return call(path, id, {
        method: "PATCH",
        query: {
          ...writeQuery,
          addParents: moving ? folderId : undefined,
          removeParents: moving
            ? previous?.parents.join(",") || undefined
            : undefined,
        },
        body: { name },
      });
    },
  };
}
