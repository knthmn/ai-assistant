import { ORPCError } from "@orpc/client";

export type AuthFailure =
  | "cancelled"
  | "alreadyRegistered"
  | "unknownPasskey"
  | "setupLinkInvalid"
  | "failed"
  | "unavailable";

export function authFailure(error: unknown): AuthFailure {
  if (error instanceof ORPCError) {
    if (error.code === "PASSKEY_UNKNOWN") return "unknownPasskey";
    if (error.code === "SETUP_TOKEN_INVALID") return "setupLinkInvalid";
    if (error.status < 500) return "failed";
    return "unavailable";
  }
  if (error instanceof Error && error.name === "NotAllowedError") {
    return "cancelled";
  }
  if (error instanceof Error && error.name === "InvalidStateError") {
    return "alreadyRegistered";
  }
  if (error instanceof TypeError) return "unavailable";
  return "failed";
}
