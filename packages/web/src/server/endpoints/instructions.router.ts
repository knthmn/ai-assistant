import {
  InstructionsDto,
  InstructionsSetInput,
} from "@/definitions/instructions.defn";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const INSTRUCTIONS_UNAVAILABLE = {
  status: 500,
  message: "The instructions are unavailable",
};

export const instructionsRouter = {
  get: authedProcedure
    .errors({ INSTRUCTIONS_UNAVAILABLE })
    .output(InstructionsDto)
    .handler(({ context, errors }) =>
      unwrapOrThrowORPC(context.cradle.instructions.get(), errors),
    ),
  set: authedProcedure
    .errors({ INSTRUCTIONS_UNAVAILABLE })
    .input(InstructionsSetInput)
    .output(InstructionsDto)
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(context.cradle.instructions.set(input.text), errors),
    ),
};
