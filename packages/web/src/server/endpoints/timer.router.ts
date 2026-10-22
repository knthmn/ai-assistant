import * as z from "zod";

import { TimerDeleteInput, TimerListDto } from "@/definitions/timer.defn";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const TIMER_NOT_FOUND = { status: 404, message: "The timer does not exist" };

export const timerRouter = {
  list: authedProcedure
    .output(TimerListDto)
    .handler(({ context }) => context.cradle.timer.list()),
  delete: authedProcedure
    .errors({ TIMER_NOT_FOUND })
    .input(TimerDeleteInput)
    .output(z.void())
    .handler(({ context, input, errors }) => {
      unwrapOrThrowORPC(
        context.cradle.timer
          .delete(input.id)
          .mapErr(() => ({ type: "TIMER_NOT_FOUND" as const })),
        errors,
      );
    }),
};
