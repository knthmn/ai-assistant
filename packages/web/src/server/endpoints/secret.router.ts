import * as z from "zod";

import {
  SecretDto,
  SecretListDto,
  SecretRevisionInput,
  SecretValueInput,
  secretValueProblems,
} from "@/definitions/secret.defn";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const SECRET_NOT_FOUND = { status: 404, message: "The secret does not exist" };
const SECRET_CHANGED = {
  status: 409,
  message: "The secret changed. Reload Settings and try again.",
};
const NO_PENDING_CHANGE = {
  status: 409,
  message: "The secret has no change to review",
};
const INVALID_SECRET_VALUE = {
  status: 400,
  message: "The value is not valid",
  data: z.object({ problem: z.enum(secretValueProblems) }),
};

const revisionErrors = { SECRET_NOT_FOUND, SECRET_CHANGED };
const reviewErrors = { ...revisionErrors, NO_PENDING_CHANGE };

export const secretRouter = {
  list: authedProcedure
    .output(SecretListDto)
    .handler(({ context }) => context.cradle.secret.list()),
  setValue: authedProcedure
    .errors({ ...revisionErrors, INVALID_SECRET_VALUE })
    .input(SecretValueInput)
    .output(SecretDto)
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(context.cradle.secret.setValue(input), errors),
    ),
  deleteValue: authedProcedure
    .errors(revisionErrors)
    .input(SecretRevisionInput)
    .output(SecretDto)
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(context.cradle.secret.deleteValue(input), errors),
    ),
  approve: authedProcedure
    .errors(reviewErrors)
    .input(SecretRevisionInput)
    .output(SecretDto.nullable())
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(context.cradle.secret.approve(input), errors),
    ),
  reject: authedProcedure
    .errors(reviewErrors)
    .input(SecretRevisionInput)
    .output(SecretDto)
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(context.cradle.secret.reject(input), errors),
    ),
};
