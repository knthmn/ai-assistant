import * as z from "zod";

export const NOTE_CONTENT_MAX_LENGTH = 2000;
export const PINNED_NOTES_MAX_LENGTH = 4000;

export const MemoryEntryDto = z.object({
  id: z.string(),
  content: z.string(),
  pinned: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type MemoryEntryDto = z.infer<typeof MemoryEntryDto>;

export const MemoryListDto = z.object({
  entries: z.array(MemoryEntryDto),
  pinnedLength: z.int(),
});
export type MemoryListDto = z.infer<typeof MemoryListDto>;

export const MemoryUpdateInput = z.object({
  id: z.string().min(1),
  content: z.string().trim().max(NOTE_CONTENT_MAX_LENGTH).optional(),
  pinned: z.boolean().optional(),
});
export type MemoryUpdateInput = z.infer<typeof MemoryUpdateInput>;

export const MemoryDeleteInput = z.object({ id: z.string().min(1) });
export type MemoryDeleteInput = z.infer<typeof MemoryDeleteInput>;
