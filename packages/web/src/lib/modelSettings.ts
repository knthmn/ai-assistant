import { useQueryClient } from "@tanstack/react-query";

import type { ModelSettingsDto } from "@/definitions/models.defn";

export const modelSettingsQueryKey = ["models"] as const;
export const modelStatusQueryKey = ["models", "status"] as const;

export function useModelSettingsUpdate() {
  const queryClient = useQueryClient();
  return (settings: ModelSettingsDto) => {
    queryClient.setQueryData(modelSettingsQueryKey, settings);
    queryClient.setQueryData(modelStatusQueryKey, { ready: settings.ready });
  };
}
