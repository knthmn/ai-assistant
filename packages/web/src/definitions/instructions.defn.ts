import * as z from "zod";

export const INSTRUCTIONS_MAX_LENGTH = 4000;

export const InstructionsDto = z.object({ text: z.string() });
export type InstructionsDto = z.infer<typeof InstructionsDto>;

export const InstructionsSetInput = z.object({
  text: z.string().trim().max(INSTRUCTIONS_MAX_LENGTH),
});
export type InstructionsSetInput = z.infer<typeof InstructionsSetInput>;
