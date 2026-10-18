import { ORPCError } from "@orpc/client";
import { os, ValidationError } from "@orpc/server";

import type { Cradle } from "@/server/cradle";

const baseProcedure = os.$context<{ headers: Headers; cradle: Cradle }>();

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
