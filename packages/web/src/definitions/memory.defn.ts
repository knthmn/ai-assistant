import * as z from "zod";

export const NOTE_CONTENT_MAX_LENGTH = 2000;

export const MemoryEntryDto = z.object({
  id: z.string(),
  content: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type MemoryEntryDto = z.infer<typeof MemoryEntryDto>;

export const MemoryListDto = z.object({
  entries: z.array(MemoryEntryDto),
});
export type MemoryListDto = z.infer<typeof MemoryListDto>;

export const MemoryUpdateInput = z.object({
  id: z.string().min(1),
  content: z.string().trim().max(NOTE_CONTENT_MAX_LENGTH),
});
export type MemoryUpdateInput = z.infer<typeof MemoryUpdateInput>;

export const MemoryDeleteInput = z.object({ id: z.string().min(1) });
export type MemoryDeleteInput = z.infer<typeof MemoryDeleteInput>;
