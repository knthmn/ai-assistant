import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useNavigationState } from "./chatSession";
import { threadLocation, threadsOptions } from "./chatView";

export function ThreadPlace({
  threadId,
  link = false,
}: {
  threadId: string | null;
  link?: boolean;
}) {
  const { t } = useLingui();
  const loaded = useQuery({ ...threadsOptions, enabled: false });
  const threads = useNavigationState()?.threads ?? loaded.data;
  if (threadId === null) {
    return (
      <span className="shrink-0">
        <Trans>No thread</Trans>
      </span>
    );
  }
  const thread = threads?.find((candidate) => candidate.id === threadId);
  if (thread === undefined) return null;
  const title = thread.title || t`Unnamed thread`;
  if (!link) {
    return (
      <span className="min-w-0 truncate">
        <Trans>Thread: {title}</Trans>
      </span>
    );
  }
  return (
    <span className="min-w-0 wrap-anywhere">
      <Trans>
        Thread:{" "}
        <Link
          {...threadLocation(threadId)}
          className="relative rounded-sm text-primary underline underline-offset-4 focus-ring outline-none pointer-coarse:before:absolute pointer-coarse:before:-inset-x-2 pointer-coarse:before:-inset-y-3 pointer-coarse:before:content-['']"
        >
          {title}
        </Link>
      </Trans>
    </span>
  );
}
