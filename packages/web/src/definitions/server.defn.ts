import * as z from "zod";

export const ServerInfoDto = z.object({ product: z.literal("ai-assistant") });
export type ServerInfoDto = z.infer<typeof ServerInfoDto>;
