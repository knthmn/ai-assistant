import { useLingui } from "@lingui/react";
import { cn } from "cn";

import { AttachmentImageLink } from "@/components/AttachmentImageLink";
import { AudioPlayer, VideoPlayer } from "@/components/MediaPlayer";
import {
  type AttachmentDto,
  attachmentUrl,
  isInlineImage,
  isInlineMedia,
} from "@/definitions/attachment.defn";
import { formatFileSize } from "@/lib/formatFileSize";
import { openOnPlainClick } from "@/lib/plainClick";

import { FileKindIcon } from "./FileKindIcon";
import { FileName } from "./FileName";
import { useOpenMedia } from "./mediaViewerControls";

const ROW_CLASS =
  "flex min-h-11 w-full min-w-0 items-center gap-2.5 px-3 py-2 text-sm md:min-h-10";
const FRAME_CLASS = "max-w-full min-w-0 overflow-hidden rounded-lg border";

type FileDetails = Pick<AttachmentDto, "name" | "size" | "mediaType">;
type FileGroup = {
  kind: "images" | "media" | "files";
  first: AttachmentDto;
  files: AttachmentDto[];
};

export function MessageFiles({
  files,
  align,
}: {
  files: AttachmentDto[];
  align: "start" | "end";
}) {
  if (files.length === 0) return null;
  return (
    <div
      className={cn(
        "flex w-full min-w-0 flex-col gap-2",
        align === "end" ? "items-end" : "items-start",
      )}
    >
      {fileGroups(files).map((group) => {
        if (group.kind === "media") {
          return <MediaFile key={group.first.id} file={group.first} />;
        }
        if (group.kind === "files") {
          return (
            <FileList key={group.first.id} count={group.files.length}>
              {group.files.map((file) => (
                <li key={file.id}>
                  <StoredFileRow file={file} />
                </li>
              ))}
            </FileList>
          );
        }
        return group.files.length === 1 ? (
          <MessageImage
            key={group.first.id}
            file={group.first}
            variant="attachment"
          />
        ) : (
          <ul
            key={group.first.id}
            className={cn(
              "flex w-full max-w-2xl flex-wrap gap-1.5",
              align === "end" && "justify-end",
            )}
          >
            {group.files.map((file) => (
              <li key={file.id} className="max-w-full">
                <MessageImage file={file} variant="row" />
              </li>
            ))}
          </ul>
        );
      })}
    </div>
  );
}

export function PendingFiles({ files }: { files: File[] }) {
  if (files.length === 0) return null;
  return (
    <FileList count={files.length}>
      {files.map((file, index) => (
        <li key={`${String(index)}:${file.name}`} className={ROW_CLASS}>
          <FileRowContent
            file={{ name: file.name, size: file.size, mediaType: file.type }}
          />
        </li>
      ))}
    </FileList>
  );
}

function fileGroups(files: AttachmentDto[]): FileGroup[] {
  const groups: FileGroup[] = [];
  for (const file of files) {
    const kind = isInlineImage(file.mediaType)
      ? "images"
      : isInlineMedia(file.mediaType)
        ? "media"
        : "files";
    const last = groups.at(-1);
    if (last?.kind === kind && kind !== "media") last.files.push(file);
    else groups.push({ kind, first: file, files: [file] });
  }
  return groups;
}

function FileList({
  count,
  children,
}: {
  count: number;
  children: React.ReactNode;
}) {
  return (
    <ul className={cn(FRAME_CLASS, "divide-y", count > 1 && "w-lg")}>
      {children}
    </ul>
  );
}

function MessageImage({
  file,
  variant,
}: {
  file: AttachmentDto;
  variant: "attachment" | "row";
}) {
  return (
    <AttachmentImageLink
      file={file}
      alt={file.name}
      variant={variant}
      onOpen={useOpenFile(file)}
    />
  );
}

function MediaFile({ file }: { file: AttachmentDto }) {
  const src = attachmentUrl(file.id);
  const video = file.mediaType.startsWith("video/");
  return (
    <div className={cn(FRAME_CLASS, "w-lg", !video && "divide-y")}>
      {video ? (
        <VideoPlayer
          src={src}
          label={file.name}
          className="aspect-video w-full bg-muted"
        />
      ) : (
        <AudioPlayer
          src={src}
          label={file.name}
          className="block h-12 w-full dark:scheme-dark [&::-webkit-media-controls-enclosure]:rounded-none [&::-webkit-media-controls-enclosure]:bg-transparent"
        />
      )}
      <StoredFileRow file={file} />
    </div>
  );
}

function StoredFileRow({ file }: { file: AttachmentDto }) {
  return (
    <a
      href={attachmentUrl(file.id)}
      download={file.name}
      onClick={openOnPlainClick(useOpenFile(file))}
      className={cn(
        ROW_CLASS,
        "outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
      )}
    >
      <FileRowContent file={file} />
    </a>
  );
}

function useOpenFile(file: AttachmentDto): (() => void) | undefined {
  const openMedia = useOpenMedia();
  return openMedia === undefined
    ? undefined
    : () => {
        openMedia(file.id);
      };
}

function FileRowContent({ file }: { file: FileDetails }) {
  const { i18n } = useLingui();
  return (
    <>
      <FileKindIcon
        mediaType={file.mediaType}
        name={file.name}
        className="size-5 shrink-0 text-muted-foreground"
      />
      <FileName name={file.name} />
      <span className="shrink-0 whitespace-nowrap text-muted-foreground tabular-nums">
        {formatFileSize(file.size, i18n.locale)}
      </span>
    </>
  );
}
