import { useLingui } from "@lingui/react";
import { useLingui as useLinguiMacro } from "@lingui/react/macro";
import { cn } from "cn";
import { XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatFileSize } from "@/lib/formatFileSize";
import { openOnPlainClick } from "@/lib/plainClick";

import { FileKindIcon } from "./FileKindIcon";

const chipClass =
  "flex max-w-72 min-w-0 items-center gap-2 rounded-xl bg-card px-3 py-2 text-sm shadow-sm";

export function FileChip({
  name,
  size,
  mediaType,
  previewUrl,
  href,
  onOpen,
  onRemove,
  className,
}: {
  name: string;
  size: number;
  mediaType: string;
  previewUrl?: string | undefined;
  href?: string;
  onOpen?: (() => void) | undefined;
  onRemove?: () => void;
  className?: string;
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

  if (href !== undefined) {
    return (
      <a
        href={href}
        download={name}
        onClick={openOnPlainClick(onOpen)}
        className={cn(
          chipClass,
          "transition-[background-color] duration-100 outline-none hover:bg-muted focus-ring",
          className,
        )}
      >
        {content}
      </a>
    );
  }

  return (
    <div className={cn(chipClass, onRemove !== undefined && "pe-1", className)}>
      {content}
      {onRemove === undefined ? null : (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t`Remove ${name}`}
          onClick={onRemove}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}
