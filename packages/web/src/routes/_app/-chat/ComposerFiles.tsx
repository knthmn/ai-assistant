import { useLingui } from "@lingui/react";
import { useLingui as useLinguiMacro } from "@lingui/react/macro";
import { cn } from "cn";
import { CircleAlertIcon, XIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger, PopoverPopup } from "@/components/ui/popover";
import { textLinkClass } from "@/components/ui/text-link";
import { openNativeAppSettings } from "@/lib/camera";
import { formatFileSize } from "@/lib/formatFileSize";

import { FileKindIcon } from "./FileKindIcon";
import { FileName } from "./FileName";
import type { Attachments } from "./useAttachments";

function FileDetails({ name, size }: { name: string; size: string }) {
  const label = useRef<HTMLSpanElement>(null);
  const [shortened, setShortened] = useState(false);
  useLayoutEffect(() => {
    const stem = label.current?.querySelector(".truncate");
    if (stem == null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setShortened(stem.scrollWidth > stem.clientWidth);
    });
    observer.observe(stem);
    return () => {
      observer.disconnect();
    };
  }, [shortened]);
  const details = (
    <span ref={label} className="flex min-w-0 flex-col text-start text-sm">
      <FileName name={name} />
      <span className="text-xs text-muted-foreground">{size}</span>
    </span>
  );
  return shortened ? (
    <Popover>
      <PopoverTrigger
        type="button"
        className="flex h-full min-w-0 items-center rounded-md focus-ring outline-none"
        aria-label={name}
      >
        {details}
      </PopoverTrigger>
      <PopoverPopup
        aria-label={name}
        className="max-w-[min(20rem,calc(100vw-2rem))] wrap-anywhere"
      >
        {name}
      </PopoverPopup>
    </Popover>
  ) : (
    details
  );
}

export function ComposerFiles({
  attachments,
  correction,
  onRemove,
}: {
  attachments: Attachments;
  correction: boolean;
  onRemove: (key: string) => void;
}) {
  const { t } = useLinguiMacro();
  const { i18n } = useLingui();
  const strip = useRef<HTMLUListElement>(null);
  const count = attachments.items.length;
  const previous = useRef(0);
  useLayoutEffect(() => {
    const list = strip.current;
    if (list !== null && count > previous.current) {
      const { scrollWidth, scrollHeight } = list;
      list.scrollLeft = scrollWidth;
      list.scrollTop = scrollHeight;
    }
    previous.current = count;
  }, [count]);

  return (
    <>
      {count > 0 && (
        <ul
          ref={strip}
          aria-label={t`Attached files`}
          className="flex shrink-0 gap-2 overflow-x-auto overscroll-contain px-3 pt-3 pb-1 max-md:[scrollbar-width:none] max-md:mask-x-from-[calc(100%-0.75rem)] md:max-h-[min(13.5rem,30dvh)] md:flex-wrap md:overflow-x-hidden md:overflow-y-auto"
        >
          {attachments.items.map(
            ({ key, file: { name, type, size }, previewUrl }) => (
              <li
                key={key}
                className={cn(
                  "relative flex h-14 max-w-66 shrink-0 items-center gap-2 rounded-lg border md:max-w-64",
                  previewUrl === undefined && "ps-2.5",
                )}
              >
                {previewUrl === undefined ? (
                  <FileKindIcon
                    mediaType={type}
                    name={name}
                    className="size-5 shrink-0 text-muted-foreground"
                  />
                ) : (
                  <img
                    src={previewUrl}
                    alt=""
                    className="h-full w-13 shrink-0 rounded-s-[7px] object-cover outline-1 -outline-offset-1 outline-media-edge"
                  />
                )}
                <FileDetails
                  name={name}
                  size={formatFileSize(size, i18n.locale)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-adaptive"
                  className="mx-0.5 text-muted-foreground pointer-coarse:mx-0"
                  aria-label={t`Remove ${name}`}
                  title={t`Remove`}
                  onClick={() => {
                    onRemove(key);
                  }}
                >
                  <XIcon aria-hidden />
                </Button>
              </li>
            ),
          )}
        </ul>
      )}
      {correction && (
        <p className="flex items-start gap-1.5 px-3.5 pt-2 text-sm text-destructive">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          {t`The original message arrived. Your changes were not sent.`}
        </p>
      )}
      {attachments.problem !== undefined && (
        <p className="flex items-start gap-1.5 px-3.5 pt-2 text-sm text-destructive">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">
            {attachments.problem.text}
            {attachments.problem.appSettings && (
              <>
                {" "}
                <button
                  type="button"
                  className={textLinkClass}
                  onClick={() => {
                    openNativeAppSettings().catch(() => {
                      attachments.report(
                        t`The app settings did not open. Open them from the Android settings.`,
                      );
                    });
                  }}
                >
                  {t`Open app settings`}
                </button>
              </>
            )}
          </span>
        </p>
      )}
    </>
  );
}
