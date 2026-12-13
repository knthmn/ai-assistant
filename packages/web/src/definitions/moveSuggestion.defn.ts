import * as z from "zod";

import { ThreadRef } from "@/definitions/thread.defn";

export const MoveSuggestionTargetDto = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new"), title: z.string() }),
  z.object({ kind: z.literal("thread"), thread: ThreadRef }),
]);
export type MoveSuggestionTargetDto = z.infer<typeof MoveSuggestionTargetDto>;

export const MoveSuggestionDto = z.object({
  id: z.uuid(),
  thread: ThreadRef,
  messageIds: z.array(z.uuid()),
  target: MoveSuggestionTargetDto,
  createdAt: z.date(),
});
export type MoveSuggestionDto = z.infer<typeof MoveSuggestionDto>;

export const MoveSuggestionInput = z.object({ id: z.uuid().toLowerCase() });
export type MoveSuggestionInput = z.infer<typeof MoveSuggestionInput>;
