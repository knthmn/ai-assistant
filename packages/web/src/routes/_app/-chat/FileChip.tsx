import { useLingui } from "@lingui/react";
import { useLingui as useLinguiMacro } from "@lingui/react/macro";
import { XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatFileSize } from "@/lib/formatFileSize";

import { FileKindIcon } from "./FileKindIcon";

export function FileChip({
  name,
  size,
  mediaType,
  previewUrl,
  onRemove,
}: {
  name: string;
  size: number;
  mediaType: string;
  previewUrl?: string | undefined;
  onRemove: () => void;
}) {
  const { t } = useLinguiMacro();
  const { i18n } = useLingui();
  const content = (
    <>
      {previewUrl === undefined ? (
        <FileKindIcon
          mediaType={mediaType}
          name={name}
          className="size-5 shrink-0 text-muted-foreground"
        />
      ) : (
        <img
          src={previewUrl}
          alt=""
          className="size-5 shrink-0 rounded-sm object-cover outline-1 -outline-offset-1 outline-media-edge"
        />
      )}
      <span className="min-w-0 truncate" title={name}>
        {name}
      </span>
      <span className="shrink-0 whitespace-nowrap text-muted-foreground">
        {formatFileSize(size, i18n.locale)}
      </span>
    </>
  );

  return (
    <div className="flex max-w-72 min-w-0 items-center gap-2 rounded-xl bg-card py-2 ps-3 pe-1 text-sm shadow-sm">
      {content}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t`Remove ${name}`}
        onClick={onRemove}
      >
        <XIcon />
      </Button>
    </div>
  );
}
