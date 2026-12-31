import { Trans, useLingui } from "@lingui/react/macro";
import { XIcon } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import type { MessageDto } from "@/definitions/message.defn";
import { quoteExcerpt } from "@/definitions/message.defn";
import { markdownExcerpt } from "@/lib/markdownExcerpt";

const VIEW_MARGIN_PX = 16;

type VisibleArea = { top: number; height: number };

function useCoveredViewport(): VisibleArea | undefined {
  const [area, setArea] = useState<VisibleArea>();
  useEffect(() => {
    const viewport = window.visualViewport;
    if (viewport === null) return;
    function read(view: VisualViewport) {
      const covered = view.scale === 1 && view.height < window.innerHeight - 1;
      setArea(
        covered ? { top: view.offsetTop, height: view.height } : undefined,
      );
    }
    const update = () => {
      read(viewport);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return area;
}

function areaStyle(area: VisibleArea): CSSProperties {
  return {
    top: area.top + area.height / 2,
    maxHeight: area.height - VIEW_MARGIN_PX,
    "--dialog-area": `${String(area.height)}px`,
  } as CSSProperties;
}

export function ChatDialog({
  open,
  locked = false,
  onClose,
  returnFocus,
  children,
}: {
  open: boolean;
  locked?: boolean;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
  children: (parts: {
    titleRef: RefObject<HTMLHeadingElement | null>;
    fieldRef: RefObject<HTMLInputElement | null>;
  }) => ReactNode;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const area = useCoveredViewport();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !locked) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        initialFocus={() =>
          (window.matchMedia("(pointer: fine)").matches
            ? fieldRef.current
            : null) ?? titleRef.current
        }
        finalFocus={returnFocus}
        style={area === undefined ? undefined : areaStyle(area)}
        className="flex max-h-[calc(100dvh-1rem)] flex-col gap-0 overflow-hidden p-0 max-sm:max-w-[calc(100%-1rem)] sm:max-w-120"
      >
        {children({ titleRef, fieldRef })}
      </DialogContent>
    </Dialog>
  );
}

export function ChatDialogHeader({
  titleRef,
  locked = false,
  children,
}: {
  titleRef: RefObject<HTMLHeadingElement | null>;
  locked?: boolean;
  children: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <div className="flex shrink-0 items-center gap-2.5 border-b py-1.5 ps-5 pe-2">
      <DialogTitle
        ref={titleRef}
        tabIndex={-1}
        className="min-w-0 flex-1 text-base/6 font-semibold outline-none"
      >
        {children}
      </DialogTitle>
      <DialogClose
        disabled={locked}
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-adaptive"
            aria-label={t`Close`}
          />
        }
      >
        <XIcon aria-hidden />
      </DialogClose>
    </div>
  );
}

export function ChatDialogBody({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4 text-sm">
      {children}
    </div>
  );
}

export function ChatDialogFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
      {children}
    </div>
  );
}

export function MessageExcerpt({ message }: { message: MessageDto }) {
  const user = message.author === "user";
  return (
    <p className="line-clamp-2 shrink-0 wrap-anywhere text-muted-foreground">
      <span className="font-medium text-foreground">
        {user ? <Trans>You:</Trans> : <Trans>Assistant:</Trans>}
      </span>{" "}
      {message.text === ""
        ? message.files.map((file) => file.name).join(", ")
        : quoteExcerpt(user ? message.text : markdownExcerpt(message.text))}
    </p>
  );
}
