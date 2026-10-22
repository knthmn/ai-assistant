import { isDefinedError, ORPCError } from "@orpc/client";

import { oauthErrorTypes } from "@/definitions/oauth.defn";

export const oauthQueryKey = ["oauth"] as const;

export type OAuthErrorCode = (typeof oauthErrorTypes)[number];

export function oauthErrorCode(error: unknown): OAuthErrorCode | undefined {
  if (!(error instanceof ORPCError) || !isDefinedError(error)) return undefined;
  const code: unknown = error.code;
  return oauthErrorTypes.find((type) => type === code);
}
