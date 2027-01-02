import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { MAIN_THREAD, type ThreadRef } from "@/definitions/thread.defn";

import { useNavigationState } from "./chatSession";
import { threadLocation, threadsOptions } from "./chatView";

const LINK_CLASS =
  "relative rounded-sm text-primary underline underline-offset-4 focus-ring outline-none pointer-coarse:before:absolute pointer-coarse:before:-inset-x-2 pointer-coarse:before:-inset-y-3 pointer-coarse:before:content-['']";

export function ThreadPlace({
  threadId,
  link = false,
}: {
  threadId: ThreadRef | null;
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
  if (threadId === MAIN_THREAD) {
    return link ? (
      <Link {...threadLocation(MAIN_THREAD)} className={LINK_CLASS}>
        <Trans>Main chat</Trans>
      </Link>
    ) : (
      <span className="shrink-0">
        <Trans>Main chat</Trans>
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
        <Link {...threadLocation(threadId)} className={LINK_CLASS}>
          {title}
        </Link>
      </Trans>
    </span>
  );
}
