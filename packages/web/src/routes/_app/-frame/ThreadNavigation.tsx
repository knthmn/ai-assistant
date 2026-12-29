import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { createContext, type ReactNode, useContext, useState } from "react";

import { useWorkingThreads } from "../-chat/AgentLiveStatus";
import { useNavigationState } from "../-chat/chatSession";
import { threadsOptions } from "../-chat/chatView";
import { useLiveStatus } from "../-chat/liveStatusStore";
import { ThreadDrafts } from "./ThreadRename";

function useThreadGroups() {
  const current = useParams({
    strict: false,
    select: (params) => params.threadId,
  });
  const working = useWorkingThreads();
  const live = useNavigationState();
  const { connection } = useLiveStatus();
  const query = useQuery({
    ...threadsOptions,
    enabled: live === undefined && connection === "lost",
  });
  const threads = live?.threads ?? query.data;
  const open = threads?.filter((thread) => thread.archivedAt === null) ?? [];
  const archived =
    threads?.filter((thread) => thread.archivedAt !== null) ?? [];
  const active = new Set(
    open
      .filter((thread) => thread.unread || working.has(thread.id))
      .map((thread) => thread.id),
  );
  const [held, setHeld] = useState<string>();
  const keep =
    current !== undefined &&
    (active.has(current) ||
      (current === held && open.some((thread) => thread.id === current)))
      ? current
      : undefined;
  if (keep !== held) setHeld(keep);

  return {
    current,
    threads,
    working,
    active,
    first: open.filter(({ id }) => active.has(id) || id === keep),
    others: open.filter(({ id }) => !active.has(id) && id !== keep),
    archived,
    failed: query.isError && !query.isFetching,
    refetch: query.refetch,
  };
}

const NavigationContext = createContext<ReturnType<
  typeof useThreadGroups
> | null>(null);

export function ThreadNavigation({ children }: { children: ReactNode }) {
  const groups = useThreadGroups();
  return (
    <NavigationContext value={groups}>
      <ThreadDrafts>{children}</ThreadDrafts>
    </NavigationContext>
  );
}

export function useThreadNavigation() {
  const navigation = useContext(NavigationContext);
  if (navigation === null) throw new Error("Missing ThreadNavigation");
  return navigation;
}
