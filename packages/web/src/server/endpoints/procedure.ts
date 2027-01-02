import { ORPCError } from "@orpc/client";
import { os, ValidationError } from "@orpc/server";
import type { ResponseHeadersPluginContext } from "@orpc/server/plugins";

import { readSessionToken, sessionCookie } from "@/server/auth/sessionCookie";
import type { Cradle } from "@/server/cradle";
import type { Session } from "@/server/services/AuthService";

const baseProcedure = os.$context<
  { headers: Headers; cradle: Cradle } & ResponseHeadersPluginContext
>();

const loggingMiddleware = baseProcedure.middleware(
  async ({ next, context }) => {
    try {
      return await next();
    } catch (error) {
      if (error instanceof ORPCError && error.status < 500) {
        context.cradle.logger.warn(error);
        throw error;
      }

      context.cradle.logger.error(error);

      if (
        error instanceof ORPCError &&
        error.code === "INTERNAL_SERVER_ERROR" &&
        error.cause instanceof ValidationError
      ) {
        context.cradle.logger.error(
          { issues: error.cause.issues },
          "Output validation failed",
        );
        throw new ORPCError("OUTPUT_VALIDATION_FAILED", {
          cause: error.cause,
        });
      }

      throw error;
    }
  },
);

export const commonProcedure = baseProcedure.use(loggingMiddleware);

export function resolveSession(context: {
  headers: Headers;
  cradle: Cradle;
  resHeaders?: Headers;
}): Session | null {
  const token = readSessionToken(context.headers, context.cradle.appOrigin);
  const session = token === null ? null : context.cradle.auth.getSession(token);
  if (session?.renewed === true) {
    context.resHeaders?.append(
      "Set-Cookie",
      sessionCookie(session.token, context.cradle.appOrigin),
    );
  }
  return session;
}

const sessionMiddleware = baseProcedure.middleware(({ context, next }) => {
  const session = resolveSession(context);
  if (session === null) {
    throw new ORPCError("UNAUTHORIZED");
  }
  return next({ context: { session } });
});

export const authedProcedure = commonProcedure.use(sessionMiddleware);
