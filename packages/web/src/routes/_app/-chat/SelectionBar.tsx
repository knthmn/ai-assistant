import { Plural, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import {
  CopyIcon,
  type LucideIcon,
  Share2Icon,
  SpoolIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import { CHAT_HEADER_CLASS } from "./chatFrame";

export function SelectionBar({
  count,
  className,
  onCancel,
  onCopy,
  onMove,
  onShare,
}: {
  count: number;
  className?: string | undefined;
  onCancel: () => void;
  onCopy: () => void;
  onMove: (() => void) | undefined;
  onShare: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const empty = count === 0;
  return (
    <header className={cn(CHAT_HEADER_CLASS, className)}>
      <BarButton label={t`Cancel selection`} icon={XIcon} onClick={onCancel} />
      <p
        aria-live="polite"
        className="min-w-0 flex-1 truncate px-1 font-semibold tabular-nums"
      >
        <Plural value={count} one="# selected" other="# selected" />
      </p>
      <BarButton
        label={t`Copy messages`}
        icon={CopyIcon}
        disabled={empty}
        onClick={onCopy}
      />
      {onMove !== undefined && (
        <BarButton
          label={t`Move to thread`}
          icon={SpoolIcon}
          disabled={empty}
          onClick={onMove}
        />
      )}
      {onShare !== undefined && (
        <BarButton
          label={t`Share messages`}
          icon={Share2Icon}
          disabled={empty}
          onClick={onShare}
        />
      )}
    </header>
  );
}

function BarButton({
  label,
  icon: Icon,
  disabled = false,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-touch"
            className="shrink-0"
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
          />
        }
      >
        <Icon aria-hidden className="size-5" />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
