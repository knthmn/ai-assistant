import {
  FileArchiveIcon,
  FileBracesIcon,
  FileCodeIcon,
  FileHeadphoneIcon,
  FileIcon,
  FileImageIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileTypeIcon,
  FileVideoCameraIcon,
  type LucideIcon,
} from "lucide-react";

type Kind =
  | "image"
  | "video"
  | "audio"
  | "data"
  | "spreadsheet"
  | "archive"
  | "code"
  | "text"
  | "font";

const KIND_ICONS: Record<Kind, LucideIcon> = {
  image: FileImageIcon,
  video: FileVideoCameraIcon,
  audio: FileHeadphoneIcon,
  data: FileBracesIcon,
  spreadsheet: FileSpreadsheetIcon,
  archive: FileArchiveIcon,
  code: FileCodeIcon,
  text: FileTextIcon,
  font: FileTypeIcon,
};

const TYPE_PREFIXES: [string, Kind][] = [
  ["image/", "image"],
  ["video/", "video"],
  ["audio/", "audio"],
  ["font/", "font"],
];

const TYPES = new Map<string, Kind>([
  ["application/json", "data"],
  ["application/x-ndjson", "data"],
  ["application/yaml", "data"],
  ["application/toml", "data"],
  ["text/csv", "spreadsheet"],
  ["text/tab-separated-values", "spreadsheet"],
  ["application/vnd.ms-excel", "spreadsheet"],
  [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "spreadsheet",
  ],
  ["application/vnd.oasis.opendocument.spreadsheet", "spreadsheet"],
  ["application/zip", "archive"],
  ["application/gzip", "archive"],
  ["application/x-gzip", "archive"],
  ["application/x-tar", "archive"],
  ["application/x-bzip2", "archive"],
  ["application/x-xz", "archive"],
  ["application/zstd", "archive"],
  ["application/x-7z-compressed", "archive"],
  ["application/vnd.rar", "archive"],
  ["application/x-rar-compressed", "archive"],
  ["text/html", "code"],
  ["text/css", "code"],
  ["text/javascript", "code"],
  ["application/javascript", "code"],
  ["application/typescript", "code"],
  ["application/xml", "code"],
  ["text/xml", "code"],
  ["application/x-sh", "code"],
  ["text/x-python", "code"],
  ["application/sql", "code"],
  ["application/pdf", "text"],
  ["application/rtf", "text"],
  ["application/msword", "text"],
  [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text",
  ],
  ["application/vnd.oasis.opendocument.text", "text"],
]);

const EXTENSIONS = new Map<string, Kind>([
  ...["png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "avif", "bmp"].map(
    (extension): [string, Kind] => [extension, "image"],
  ),
  ...["mp4", "mov", "webm", "mkv", "avi"].map((extension): [string, Kind] => [
    extension,
    "video",
  ]),
  ...["mp3", "wav", "m4a", "ogg", "flac", "aac", "opus"].map(
    (extension): [string, Kind] => [extension, "audio"],
  ),
  ...["json", "jsonl", "ndjson", "yaml", "yml", "toml"].map(
    (extension): [string, Kind] => [extension, "data"],
  ),
  ...["csv", "tsv", "xls", "xlsx", "ods"].map((extension): [string, Kind] => [
    extension,
    "spreadsheet",
  ]),
  ...["zip", "gz", "tgz", "tar", "bz2", "xz", "zst", "7z", "rar"].map(
    (extension): [string, Kind] => [extension, "archive"],
  ),
  ...[
    "js",
    "jsx",
    "ts",
    "tsx",
    "mjs",
    "cjs",
    "py",
    "rb",
    "go",
    "rs",
    "java",
    "kt",
    "swift",
    "c",
    "h",
    "cpp",
    "cs",
    "php",
    "sh",
    "bash",
    "zsh",
    "sql",
    "html",
    "css",
    "scss",
    "xml",
  ].map((extension): [string, Kind] => [extension, "code"]),
  ...["txt", "md", "pdf", "rtf", "doc", "docx", "odt", "log"].map(
    (extension): [string, Kind] => [extension, "text"],
  ),
  ...["ttf", "otf", "woff", "woff2"].map((extension): [string, Kind] => [
    extension,
    "font",
  ]),
]);

function kindOf(mediaType: string, name: string): Kind | undefined {
  const type = mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  const byType =
    TYPES.get(type) ??
    TYPE_PREFIXES.find(([prefix]) => type.startsWith(prefix))?.[1] ??
    (type.endsWith("+json") ? "data" : undefined) ??
    (type.endsWith("+xml") ? "code" : undefined);
  if (byType !== undefined) return byType;
  const dot = name.lastIndexOf(".");
  const byName =
    dot > 0 ? EXTENSIONS.get(name.slice(dot + 1).toLowerCase()) : undefined;
  if (byName !== undefined) return byName;
  return type.startsWith("text/") ? "text" : undefined;
}

export function FileKindIcon({
  mediaType,
  name,
  className,
}: {
  mediaType: string;
  name: string;
  className?: string;
}) {
  const kind = kindOf(mediaType, name);
  const Icon = kind === undefined ? FileIcon : KIND_ICONS[kind];
  return <Icon aria-hidden className={className} />;
}
