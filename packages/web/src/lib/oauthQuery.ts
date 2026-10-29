import { oauthErrorTypes } from "@/definitions/oauth.defn";
import { definedErrorCode } from "@/lib/definedErrorCode";

export const oauthQueryKey = ["oauth"] as const;

export type OAuthErrorCode = (typeof oauthErrorTypes)[number];

export function oauthErrorCode(error: unknown): OAuthErrorCode | undefined {
  return definedErrorCode(error, oauthErrorTypes);
}
