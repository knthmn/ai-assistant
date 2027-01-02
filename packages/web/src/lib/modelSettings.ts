import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import type { ModelSettingsDto } from "@/definitions/models.defn";
import { client } from "@/lib/orpc";

const REFRESH_POLL_MS = 1000;

export const modelSettingsQueryKey = ["models"] as const;
export const modelStatusQueryKey = ["models", "status"] as const;

export function useModelSettingsUpdate() {
  const queryClient = useQueryClient();
  return (settings: ModelSettingsDto) => {
    queryClient.setQueryData(modelSettingsQueryKey, settings);
    queryClient.setQueryData(modelStatusQueryKey, { ready: settings.ready });
  };
}

export function useModelSettings() {
  const queryClient = useQueryClient();
  const [opened] = useState(() => Date.now());
  const query = useQuery({
    queryKey: modelSettingsQueryKey,
    queryFn: async () => {
      const settings = await client.models.get();
      queryClient.setQueryData(modelStatusQueryKey, { ready: settings.ready });
      return settings;
    },
    refetchInterval: ({ state }) => {
      if (state.data?.catalogRefresh.running) return REFRESH_POLL_MS;
      const active = state.data?.fallbackActive;
      if (!active?.length) return false;
      const until = Math.min(...active.map((item) => Date.parse(item.until)));
      return Math.max(REFRESH_POLL_MS, until - Date.now());
    },
  });
  return { query, now: Math.max(opened, query.dataUpdatedAt) };
}
