import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  InfoIcon,
  type LucideIcon,
  MessageSquareTextIcon,
  MinusIcon,
  PlusIcon,
  Share2Icon,
  XIcon,
} from "lucide-react";
import { type RefObject, useRef, useLayoutEffect, useState } from "react";
import { useController, useLightboxState } from "yet-another-react-lightbox";

import { Button, buttonVariants } from "@/components/ui/button";
import { Menu, MenuItem, MenuTrigger, MenuPopup } from "@/components/ui/menu";
import {
  attachmentDownloadUrl,
  attachmentUrl,
  isServedInline,
} from "@/definitions/attachment.defn";
import type { MediaItemDto } from "@/definitions/media.defn";
import { threadRefOf } from "@/definitions/thread.defn";
import { canCopyImage, canShareFile } from "@/lib/fileActions";
import { formatFileSize } from "@/lib/formatFileSize";
import { useIsNativeApp } from "@/lib/nativeApp";

import { WIDE_SCREEN_QUERY } from "../-frame/breakpoints";
import { threadLocation } from "./chatView";
import { FileName } from "./FileName";
import type { PreviewKind } from "./previewKind";
import { useMediaQuery } from "./useMediaQuery";
export interface ZoomControl {
  canZoomIn: boolean;
  canZoomOut: boolean;
  zoomIn: () => void;
  zoomOut: () => void;
}

export interface LoadError {
  text: string;
  retry?: () => void;
}

function ViewerButton({
  label,
  icon: Icon,
  onClick,
  disabled,
  preview = false,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  preview?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-adaptive"
      aria-label={label}
      title={label}
      disabled={disabled}
      data-preview-action={preview || undefined}
      focusableWhenDisabled
      className="max-md:size-11"
      onClick={onClick}
    >
      <Icon aria-hidden />
    </Button>
  );
}

function ViewerLink({
  label,
  icon: Icon,
  href,
  download,
  disabled,
}: {
  label: string;
  icon: LucideIcon;
  href: string;
  download?: string;
  disabled: boolean;
}) {
  return (
    <a
      href={disabled ? undefined : href}
      aria-disabled={disabled}
      aria-label={label}
      title={label}
      className={buttonVariants({
        variant: "ghost",
        size: "icon-adaptive",
        className: "max-md:size-11",
      })}
      {...(download === undefined
        ? { target: "_blank", rel: "noopener" }
        : { download })}
    >
      <Icon aria-hidden />
    </a>
  );
}

function stopSwipe(event: React.PointerEvent) {
  event.stopPropagation();
}

function useSilentCarousel(bar: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    bar.current
      ?.closest(".yarl__root")
      ?.querySelector(".yarl__carousel")
      ?.setAttribute("aria-live", "off");
  }, [bar]);
}

export interface FileActions {
  busy: "share" | "copy" | undefined;
  notice: { tone: "info" | "error"; text: string } | undefined;
  share: (file: MediaItemDto) => Promise<void>;
  copy: (file: MediaItemDto) => Promise<void>;
}

export function ViewerControls({
  item,
  kind,
  position,
  total,
  zoom,
  pageLabel,
  scale,
  actions,
  loadError,
  onInfo,
  onShowInChat,
}: {
  item: MediaItemDto | undefined;
  kind: PreviewKind | undefined;
  position: number | undefined;
  total: number;
  zoom: ZoomControl | undefined;
  scale: number;
  pageLabel: string | undefined;
  actions: FileActions;
  loadError: LoadError | undefined;
  onInfo: () => void;
  onShowInChat: (item: MediaItemDto) => void;
}) {
  const { t, i18n } = useLingui();
  const { close, focus } = useController();
  const feedback = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = feedback.current;
    const root = element?.closest<HTMLElement>(".yarl__root");
    if (element === null || !root) return;
    const reserve = () => {
      root.style.setProperty(
        "--file-feedback-height",
        `${String(element.offsetHeight)}px`,
      );
    };
    reserve();
    const observer = new ResizeObserver(reserve);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--file-feedback-height");
    };
  }, []);
  const wide = useMediaQuery(WIDE_SCREEN_QUERY);
  const bar = useRef<HTMLDivElement>(null);
  useSilentCarousel(bar);
  const filename = item?.name;
  const counter =
    position !== undefined && total > 0 ? t`${position} of ${total}` : "";
  const tools =
    zoom !== undefined && (kind !== "pdf" || pageLabel !== undefined) ? (
      <div
        data-preview-action=""
        className="flex shrink-0 items-center text-sm tabular-nums"
      >
        {wide && pageLabel !== undefined && <p className="pe-3">{pageLabel}</p>}
        <ViewerButton
          label={t`Zoom out`}
          icon={MinusIcon}
          disabled={!zoom.canZoomOut}
          onClick={zoom.zoomOut}
        />
        <span aria-live="polite" className="w-12 text-center">
          {new Intl.NumberFormat(i18n.locale, { style: "percent" }).format(
            scale,
          )}
        </span>
        <ViewerButton
          label={t`Zoom in`}
          icon={PlusIcon}
          disabled={!zoom.canZoomIn}
          onClick={zoom.zoomIn}
        />
      </div>
    ) : null;
  const { notice, busy } = actions;
  return (
    <>
      <div
        ref={bar}
        onPointerDown={stopSwipe}
        className="absolute inset-x-0 top-0 flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center gap-1 border-b bg-background px-1.5 pt-[env(safe-area-inset-top)] md:ps-4"
      >
        {!wide && (
          <ViewerButton
            label={t`Close viewer`}
            icon={ArrowLeftIcon}
            onClick={close}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex overflow-hidden text-sm font-medium">
            {item !== undefined && <FileName name={item.name} />}
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {wide
              ? counter
              : (pageLabel ??
                (item === undefined
                  ? ""
                  : formatFileSize(item.size, i18n.locale)))}
          </p>
          <span role="status" aria-atomic="true" className="sr-only">
            {filename !== undefined &&
              counter !== "" &&
              t`${filename}, ${counter}`}
          </span>
        </div>
        {item !== undefined && (
          <Toolbar
            item={item}
            image={kind === "image"}
            actions={actions}
            wide={wide}
            onInfo={onInfo}
            onShowInChat={onShowInChat}
          />
        )}
        {wide && (
          <span className="ms-1 border-s ps-1">
            <ViewerButton
              label={t`Close viewer`}
              icon={XIcon}
              onClick={close}
            />
          </span>
        )}
      </div>
      <div
        ref={feedback}
        className="absolute inset-x-0 top-[calc(3.5rem+env(safe-area-inset-top))] flex flex-col items-center gap-2 bg-background px-3 text-sm"
        onPointerDown={stopSwipe}
      >
        <p
          aria-live="polite"
          className={cn(
            "py-2 text-center empty:py-0",
            notice?.tone === "error" && "text-destructive-foreground",
          )}
        >
          {notice?.text}
        </p>
        {loadError !== undefined && (
          <div role="alert" className="flex items-center gap-3 py-2">
            <p className="text-destructive-foreground">{loadError.text}</p>
            {loadError.retry !== undefined && (
              <Button
                type="button"
                variant="outline"
                className="max-md:h-11 pointer-coarse:h-11"
                onClick={() => {
                  focus();
                  loadError.retry?.();
                }}
              >
                <Trans>Retry</Trans>
              </Button>
            )}
          </div>
        )}
      </div>
      {wide && total > 1 && (
        <>
          <FileArrow next={false} wide />
          <FileArrow next wide />
        </>
      )}
      <div
        onPointerDown={stopSwipe}
        className="absolute inset-x-0 bottom-0 border-t bg-background pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex min-h-14 items-center gap-4 px-4 py-1.5">
          {item !== undefined ? (
            <Caption key={item.id} item={item} disabled={busy !== undefined} />
          ) : (
            <div className="flex-1" />
          )}
          {wide && tools}
        </div>
        {!wide && (total > 1 || tools !== null) && (
          <div className="flex h-12 items-center justify-between border-t px-1.5">
            {total > 1 ? (
              <div
                role="group"
                aria-label={t`Files`}
                className="flex items-center text-sm tabular-nums"
              >
                <FileArrow next={false} wide={false} />
                <span className="min-w-20 text-center">{counter}</span>
                <FileArrow next wide={false} />
              </div>
            ) : (
              <span />
            )}
            {tools}
          </div>
        )}
      </div>
    </>
  );
}

function FileArrow({ next, wide }: { next: boolean; wide: boolean }) {
  const { t } = useLingui();
  const controller = useController();
  const { currentIndex, slides } = useLightboxState();
  const label = next ? t`Next file` : t`Previous file`;
  const Icon = next ? ChevronRightIcon : ChevronLeftIcon;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-touch"
      title={label}
      aria-label={label}
      disabled={next ? currentIndex >= slides.length - 1 : currentIndex === 0}
      focusableWhenDisabled
      onClick={() => {
        if (next) controller.next();
        else controller.prev();
      }}
      onPointerDown={stopSwipe}
      className={cn(
        wide && "absolute top-1/2 -translate-y-1/2",
        wide && (next ? "end-3" : "start-3"),
      )}
    >
      <Icon aria-hidden className="size-6" />
    </Button>
  );
}

function Toolbar({
  item,
  image,
  wide,
  actions,
  onInfo,
  onShowInChat,
}: {
  item: MediaItemDto;
  image: boolean;
  wide: boolean;
  actions: FileActions;
  onInfo: () => void;
  onShowInChat: (item: MediaItemDto) => void;
}) {
  const { t } = useLingui();
  const native = useIsNativeApp();
  const fine = useMediaQuery("(pointer: fine)");
  const disabled = actions.busy !== undefined;
  const shareable = canShareFile(item),
    copyable = image && canCopyImage(),
    tab = !native && fine && isServedInline(item.mediaType);
  const share = () => {
    void actions.share(item);
  };
  const copy = () => {
    void actions.copy(item);
  };
  return (
    <div
      role="group"
      aria-label={t`File actions`}
      aria-busy={disabled}
      className="flex shrink-0 items-center md:ps-4"
    >
      <Button
        type="button"
        variant="ghost"
        size={wide ? "default" : "icon-touch"}
        className="pointer-coarse:h-11"
        disabled={disabled}
        aria-label={t`Show in chat`}
        title={t`Show in chat`}
        onClick={() => {
          onShowInChat(item);
        }}
      >
        <MessageSquareTextIcon aria-hidden />
        {wide && <Trans>Show in chat</Trans>}
      </Button>
      <ViewerLink
        label={t`Download`}
        icon={DownloadIcon}
        href={attachmentDownloadUrl(item.id)}
        download={item.name}
        disabled={disabled}
      />
      {wide ? (
        <>
          {shareable && (
            <ViewerButton
              label={t`Share`}
              icon={Share2Icon}
              disabled={disabled}
              onClick={share}
            />
          )}
          {copyable && (
            <ViewerButton
              label={t`Copy image`}
              icon={CopyIcon}
              preview
              disabled={disabled}
              onClick={copy}
            />
          )}
          {tab && (
            <ViewerLink
              label={t`Open in new tab`}
              icon={ExternalLinkIcon}
              href={attachmentUrl(item.id)}
              disabled={disabled}
            />
          )}
          <ViewerButton
            label={t`Info`}
            icon={InfoIcon}
            disabled={disabled}
            onClick={onInfo}
          />
        </>
      ) : (
        <Menu>
          <MenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-touch"
                aria-label={t`More actions`}
                title={t`More actions`}
              />
            }
          >
            <EllipsisIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup
            onKeyDown={(event) => {
              event.stopPropagation();
            }}
          >
            {shareable && (
              <MenuItem
                className="min-h-11"
                disabled={disabled}
                onClick={share}
              >
                <Share2Icon aria-hidden />
                <Trans>Share</Trans>
              </MenuItem>
            )}
            {copyable && (
              <MenuItem className="min-h-11" disabled={disabled} onClick={copy}>
                <CopyIcon aria-hidden />
                <Trans>Copy image</Trans>
              </MenuItem>
            )}
            {tab && (
              <MenuItem
                className="min-h-11"
                disabled={disabled}
                render={
                  <a
                    aria-label={t`Open in new tab`}
                    href={disabled ? undefined : attachmentUrl(item.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                  />
                }
              >
                <ExternalLinkIcon aria-hidden />
                <Trans>Open in new tab</Trans>
              </MenuItem>
            )}
            <MenuItem className="min-h-11" disabled={disabled} onClick={onInfo}>
              <InfoIcon aria-hidden />
              <Trans>Info</Trans>
            </MenuItem>
          </MenuPopup>
        </Menu>
      )}
    </div>
  );
}
function Caption({
  item,
  disabled,
}: {
  item: MediaItemDto;
  disabled: boolean;
}) {
  const { t, i18n } = useLingui();
  const [expanded, setExpanded] = useState(false);
  const date = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
  }).format(item.createdAt);
  const sent = item.author === "user" ? t`You, ${date}` : t`Assistant, ${date}`;
  if (item.excerpt === "")
    return <p className="flex-1 text-xs text-muted-foreground">{sent}</p>;
  return (
    <div className="min-w-0 flex-1 text-sm">
      <button
        type="button"
        onKeyDown={(event) => {
          if (expanded && event.key === "Escape") {
            event.stopPropagation();
            setExpanded(false);
          }
        }}
        aria-expanded={expanded}
        title={expanded ? t`Show less` : t`Show more`}
        onClick={() => {
          setExpanded((v) => !v);
        }}
        className="block min-h-11 w-full rounded-sm text-start focus-ring outline-none"
      >
        <span className="block text-xs text-muted-foreground">{sent}</span>
        <span
          className={cn(
            "block",
            expanded
              ? "max-h-[40dvh] touch-pan-y overflow-y-auto wrap-anywhere whitespace-pre-wrap"
              : "truncate",
          )}
        >
          {item.excerpt}
        </span>
      </button>
      {expanded && (
        <Link
          {...threadLocation(threadRefOf(item.threadId), item.messageId)}
          replace
          disabled={disabled}
          className="inline-flex min-h-8 items-center rounded-sm text-primary underline focus-ring outline-none aria-disabled:opacity-50 max-md:min-h-11 pointer-coarse:min-h-11"
        >
          <Trans>Read all in chat</Trans>
        </Link>
      )}
    </div>
  );
}
