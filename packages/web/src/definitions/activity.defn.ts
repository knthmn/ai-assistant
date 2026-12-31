import * as z from "zod";

export const activityLevels = [
  "verbose",
  "info",
  "warning",
  "failure",
] as const;
export const ActivityLevel = z.enum(activityLevels);
export type ActivityLevel = z.infer<typeof ActivityLevel>;

export function levelsAtLeast(minLevel: ActivityLevel): ActivityLevel[] {
  return activityLevels.slice(activityLevels.indexOf(minLevel));
}

export const activityRanges = ["1h", "24h", "7d", "30d"] as const;
export const ActivityRange = z.enum(activityRanges);
export type ActivityRange = z.infer<typeof ActivityRange>;

export const ACTIVITY_TEXT_MAX_LENGTH = 20_000;
export const ACTIVITY_SEARCH_MAX_LENGTH = 500;

export const ActivityDto = z.object({
  id: z.uuid(),
  level: ActivityLevel,
  text: z.string(),
  threadId: z.uuid().nullable(),
  threadRecorded: z.boolean(),
  createdAt: z.date(),
});
export type ActivityDto = z.infer<typeof ActivityDto>;

export const ActivityQuery = z.object({
  cursor: z.uuid().toLowerCase().optional(),
  limit: z.number().int().min(1).max(100).default(50),
  minLevel: ActivityLevel.default("info"),
  since: z.date().optional(),
});
export type ActivityQuery = z.infer<typeof ActivityQuery>;

export const ActivityPageDto = z.object({
  entries: z.array(ActivityDto),
  hasMore: z.boolean(),
});
export type ActivityPageDto = z.infer<typeof ActivityPageDto>;

export const ActivitySearchInput = z.object({
  text: z.string().trim().min(1).max(ACTIVITY_SEARCH_MAX_LENGTH),
  minLevel: ActivityLevel.optional(),
  since: z.date().optional(),
  limit: z.number().int().min(1).max(100).default(20),
});
export type ActivitySearchInput = z.infer<typeof ActivitySearchInput>;

export const ActivitySearchDto = z.array(ActivityDto);
export type ActivitySearchDto = z.infer<typeof ActivitySearchDto>;

export const ACTIVITY_OVERVIEW_LIMIT = 5;

export const ActivityOverviewInput = z.object({ problemsSince: z.date() });
export type ActivityOverviewInput = z.infer<typeof ActivityOverviewInput>;

export const ActivityOverviewDto = z.object({
  failures: z.number().int().nonnegative(),
  warnings: z.number().int().nonnegative(),
  problems: z.array(ActivityDto),
  work: z.array(ActivityDto),
});
export type ActivityOverviewDto = z.infer<typeof ActivityOverviewDto>;

export const ActivityEventDto = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), latestId: z.uuid().nullable() }),
  z.object({ type: z.literal("changed") }),
  z.object({ type: z.literal("heartbeat") }),
]);
export type ActivityEventDto = z.infer<typeof ActivityEventDto>;
export type ActivityChangedEvent = Extract<
  ActivityEventDto,
  { type: "changed" }
>;
