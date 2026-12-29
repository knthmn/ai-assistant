import { queryOptions } from "@tanstack/react-query";

import { client } from "@/lib/orpc";

export const skillsQuery = queryOptions({
  queryKey: ["skills"],
  queryFn: () => client.skill.list(),
  staleTime: 0,
  refetchOnMount: "always",
  retry: false,
  networkMode: "always",
});
