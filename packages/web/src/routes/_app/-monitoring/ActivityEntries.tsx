import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useId, useMemo } from "react";

import { RetryNotice } from "@/components/layout/notice";
import type { ActivityDto, ActivityLevel } from "@/definitions/activity.defn";
import { markdownLines } from "@/lib/markdownLines";
import { useFullTime } from "@/lib/useFullTime";

import { ThreadPlace } from "../-chat/ThreadPlace";

const SKELETON_WIDTHS = ["w-3/4", "w-1/2", "w-2/3", "w-3/5"];

export function LevelLabel({ level }: { level: ActivityLevel }) {
  if (level === "info") return null;
  if (level === "verbose") {
    return (
      <span className="shrink-0 text-muted-foreground">
        <Trans>Skipped</Trans>
      </span>
    );
  }
  const Icon = level === "failure" ? CircleAlertIcon : TriangleAlertIcon;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 font-medium",
        level === "failure" ? "text-destructive" : "text-warning-foreground",
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {level === "failure" ? <Trans>Failed</Trans> : <Trans>Warning</Trans>}
    </span>
  );
}

export function EntryThread({
  entry,
  link = false,
}: {
  entry: ActivityDto;
  link?: boolean;
}) {
  return entry.threadId === null && !entry.threadRecorded ? null : (
    <ThreadPlace threadId={entry.threadId} link={link} />
  );
}

export function EntryList({
  label,
  entries,
  time,
  onOpen,
}: {
  label?: string | undefined;
  entries: readonly ActivityDto[];
  time: (date: Date) => string;
  onOpen: (entry: ActivityDto) => void;
}) {
  return (
    <ul aria-label={label} className="divide-y border-y">
      {entries.map((entry) => (
        <EntryRow
          key={entry.id}
          entry={entry}
          time={time(entry.createdAt)}
          onOpen={() => {
            onOpen(entry);
          }}
        />
      ))}
    </ul>
  );
}

function EntryRow({
  entry,
  time,
  onOpen,
}: {
  entry: ActivityDto;
  time: string;
  onOpen: () => void;
}) {
  const factsId = useId();
  const fullTime = useFullTime();
  const lines = useMemo(() => markdownLines(entry.text), [entry.text]);
  const rest = lines.slice(1).join(" ");
  return (
    <li className="relative flex flex-col gap-0.5 py-3 hover:bg-muted/40">
      <button
        type="button"
        data-entry={entry.id}
        aria-haspopup="dialog"
        aria-describedby={factsId}
        className="rounded-sm text-start text-sm/6 focus-ring outline-none"
        onClick={onOpen}
      >
        <span
          aria-hidden
          title={fullTime(entry.createdAt)}
          className="absolute inset-0"
        />
        <span
          className={cn(
            "line-clamp-3 wrap-anywhere",
            entry.level === "verbose" ? "text-muted-foreground" : "font-medium",
          )}
        >
          {lines[0] ?? <Trans>Entry without text</Trans>}
        </span>
      </button>
      {rest !== "" && (
        <p className="line-clamp-1 text-sm wrap-anywhere text-muted-foreground">
          {rest}
        </p>
      )}
      <p
        id={factsId}
        className="flex items-center gap-3 text-xs text-muted-foreground"
      >
        <LevelLabel level={entry.level} />{" "}
        <time dateTime={entry.createdAt.toISOString()} className="shrink-0">
          {time}
        </time>{" "}
        <EntryThread entry={entry} />
      </p>
    </li>
  );
}

export function EntriesLoad({
  failed,
  retrying,
  onRetry,
  error,
}: {
  failed: boolean;
  retrying: boolean;
  onRetry: () => void;
  error: ReactNode;
}) {
  const { t } = useLingui();
  if (failed) {
    return (
      <div className="border-y py-2">
        <RetryNotice tone="error" retrying={retrying} onRetry={onRetry}>
          {error}
        </RetryNotice>
      </div>
    );
  }
  return (
    <div
      role="status"
      aria-label={t`Loading activity…`}
      className="divide-y border-y"
    >
      {SKELETON_WIDTHS.map((width) => (
        <div key={width} className="flex flex-col gap-2.5 py-4">
          <span className={cn("block h-3 rounded-sm bg-muted", width)} />
          <span className="block h-2.5 w-1/4 rounded-sm bg-muted" />
        </div>
      ))}
    </div>
  );
}
