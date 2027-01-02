import type { QueryClient } from "@tanstack/react-query";

import type { AuthStatusDto } from "@/definitions/auth.defn";
import { client, orpc } from "@/lib/orpc";

const STATUS_TIMEOUT_MS = 10_000;

export class ServerUnreachableError extends Error {
  override name = "ServerUnreachableError";
}

export function keepAuthStatus(queryClient: QueryClient) {
  queryClient.setQueryDefaults(orpc.auth.status.queryKey(), {
    gcTime: Infinity,
  });
}

export async function loadAuthStatus(
  queryClient: QueryClient,
): Promise<AuthStatusDto> {
  const queryKey = orpc.auth.status.queryKey();
  try {
    return await queryClient.query({
      queryKey,
      queryFn: ({ signal }) =>
        client.auth.status(undefined, {
          signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(STATUS_TIMEOUT_MS),
          ]),
        }),
      networkMode: "always",
    });
  } catch (error) {
    const known = queryClient.getQueryData<AuthStatusDto>(queryKey);
    if (known !== undefined) return known;
    throw new ServerUnreachableError("The server did not answer", {
      cause: error,
    });
  }
}
