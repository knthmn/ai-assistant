import * as z from "zod";

export const WebSearchProvider = z.enum(["exa", "brave"]);
export type WebSearchProvider = z.infer<typeof WebSearchProvider>;

export const WebSettingsDto = z.object({
  provider: WebSearchProvider,
  configured: z.object({
    exa: z.boolean(),
    brave: z.boolean(),
  }),
});
export type WebSettingsDto = z.infer<typeof WebSettingsDto>;

export const WebSettingsUpdateInput = z
  .object({
    provider: WebSearchProvider,
    apiKey: z.string().trim().min(1).max(10_000).optional(),
    removeKey: z.boolean().optional(),
  })
  .refine(
    ({ apiKey, removeKey }) => apiKey === undefined || removeKey !== true,
    { message: "Choose either key replacement or removal" },
  );
export type WebSettingsUpdateInput = z.infer<typeof WebSettingsUpdateInput>;
