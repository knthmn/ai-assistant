import { Trans, useLingui } from "@lingui/react/macro";
import { DownloadIcon, FileXIcon, Share2Icon } from "lucide-react";
import { createContext, use } from "react";
import { useController } from "yet-another-react-lightbox";

import { Button, buttonVariants } from "@/components/ui/button";
import { attachmentDownloadUrl } from "@/definitions/attachment.defn";
import type { MediaItemDto } from "@/definitions/media.defn";
import { formatFileSize } from "@/lib/formatFileSize";

import { FileKindIcon } from "./FileKindIcon";

export const FileBusyContext = createContext(false);

export function SlideState({
  item,
  text,
  retry,
  share,
}: {
  item: MediaItemDto;
  text: string;
  retry?: () => void;
  share?: (item: MediaItemDto) => void;
}) {
  const { t, i18n } = useLingui();
  const busy = use(FileBusyContext);
  const { focus } = useController();
  const failed = retry !== undefined;
  return (
    <div
      data-preview-failed={failed || undefined}
      className="flex size-full touch-pan-y flex-col items-center gap-4 overflow-y-auto px-6 py-3 text-center text-sm"
    >
      <div className="mt-auto">
        {failed ? (
          <FileXIcon
            aria-hidden
            className="size-12 text-muted-foreground"
            strokeWidth={1.5}
          />
        ) : (
          <FileKindIcon
            mediaType={item.mediaType}
            name={item.name}
            className="size-12 text-muted-foreground"
          />
        )}
      </div>
      <div className="flex w-full max-w-md min-w-0 flex-col gap-1">
        {failed ? (
          <p role="alert" className="font-medium">
            {text}
          </p>
        ) : (
          <>
            <p className="font-medium wrap-anywhere">{item.name}</p>
            <p className="text-muted-foreground">{text}</p>
            <p className="text-muted-foreground">
              {formatFileSize(item.size, i18n.locale)}
            </p>
          </>
        )}
      </div>
      <div
        className="mb-auto flex flex-wrap justify-center gap-2"
        onPointerDown={(event) => {
          event.stopPropagation();
        }}
      >
        {retry !== undefined && (
          <Button
            type="button"
            variant="outline"
            className="max-md:h-11 pointer-coarse:h-11"
            onClick={() => {
              focus();
              retry();
            }}
            disabled={busy}
          >
            <Trans>Retry</Trans>
          </Button>
        )}
        {share !== undefined && (
          <Button
            type="button"
            variant="outline"
            className="max-md:h-11 pointer-coarse:h-11"
            disabled={busy}
            focusableWhenDisabled
            onClick={() => {
              share(item);
            }}
          >
            <Share2Icon aria-hidden />
            <Trans>Share</Trans>
          </Button>
        )}
        <a
          href={busy ? undefined : attachmentDownloadUrl(item.id)}
          aria-disabled={busy}
          aria-label={t`Download file`}
          download={item.name}
          className={buttonVariants({
            variant: failed ? "outline" : "default",
            className: "max-md:h-11 pointer-coarse:h-11",
          })}
        >
          <DownloadIcon aria-hidden />
          <Trans>Download</Trans>
        </a>
      </div>
    </div>
  );
}
