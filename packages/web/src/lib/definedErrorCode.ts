import { isDefinedError, ORPCError } from "@orpc/client";

export function definedErrorCode<const TCode extends string>(
  error: unknown,
  codes: readonly TCode[],
): TCode | undefined {
  if (!(error instanceof ORPCError) || !isDefinedError(error)) return undefined;
  const code: unknown = error.code;
  return codes.find((item) => item === code);
}
