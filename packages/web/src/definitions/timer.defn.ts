import * as z from "zod";

export const timerKinds = ["once", "cron"] as const;
export const TimerKind = z.enum(timerKinds);
export type TimerKind = z.infer<typeof TimerKind>;

export const TIMER_NOTE_MAX_LENGTH = 2000;

export const TimerDto = z.object({
  id: z.string(),
  note: z.string(),
  kind: TimerKind,
  cron: z.string().nullable(),
  localAt: z.string().nullable(),
  nextRunAt: z.date(),
  timeZone: z.string(),
  createdAt: z.date(),
});
export type TimerDto = z.infer<typeof TimerDto>;

export const TimerListDto = z.array(TimerDto);
export type TimerListDto = z.infer<typeof TimerListDto>;

export const TimerDeleteInput = z.object({ id: z.string().min(1) });
export type TimerDeleteInput = z.infer<typeof TimerDeleteInput>;
