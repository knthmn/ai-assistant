import * as z from "zod";

import {
  MemoryDeleteInput,
  MemoryEntryDto,
  MemoryListDto,
  MemoryUpdateInput,
} from "@/definitions/memory.defn";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const MEMORY_NOT_FOUND = { status: 404, message: "The note does not exist" };
const INVALID_MEMORY = {
  status: 400,
  message: "The note is not valid",
  data: z.object({ message: z.string() }),
};
const PINNED_BUDGET_EXCEEDED = {
  status: 409,
  message: "Pinned notes would exceed their length limit",
  data: z.object({ used: z.int(), limit: z.int(), needed: z.int() }),
};

export const memoryRouter = {
  list: authedProcedure
    .output(MemoryListDto)
    .handler(({ context }) => context.cradle.memory.list()),
  updateNote: authedProcedure
    .errors({ MEMORY_NOT_FOUND, INVALID_MEMORY, PINNED_BUDGET_EXCEEDED })
    .input(MemoryUpdateInput)
    .output(MemoryEntryDto)
    .handler(({ context, input: { id, ...changes }, errors }) =>
      unwrapOrThrowORPC(context.cradle.memory.updateNote(id, changes), errors),
    ),
  delete: authedProcedure
    .errors({ MEMORY_NOT_FOUND })
    .input(MemoryDeleteInput)
    .output(z.void())
    .handler(({ context, input, errors }) => {
      unwrapOrThrowORPC(context.cradle.memory.delete(input.id), errors);
    }),
};
