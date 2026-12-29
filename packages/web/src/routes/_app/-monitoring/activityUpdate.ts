import type { ActivityConnection } from "./useActivityStream";

type QueryUpdate = {
  isError: boolean;
  isFetching: boolean;
  fetchStatus: "fetching" | "paused" | "idle";
  dataUpdatedAt: number;
};

export function activityUpdate(
  query: QueryUpdate,
  { lost: streamLost, heardAt }: Pick<ActivityConnection, "lost" | "heardAt">,
) {
  const lost = streamLost || query.fetchStatus === "paused";
  const failed = query.isError && !lost;
  const loadedAt = query.dataUpdatedAt;
  const updatedAt =
    query.isError || !streamLost ? loadedAt : Math.max(loadedAt, heardAt ?? 0);
  return {
    lost,
    failed,
    stale: lost || failed,
    unavailable: query.isError || query.fetchStatus === "paused",
    updatedAt: updatedAt === 0 ? undefined : updatedAt,
    retrying: query.isFetching,
  };
}
