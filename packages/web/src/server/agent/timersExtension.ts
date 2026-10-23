import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  section,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";

import { TIMER_NOTE_MAX_LENGTH, type TimerDto } from "@/definitions/timer.defn";
import {
  describeSchedule,
  type TimerError,
  TIMERS_MAX,
  type TimerService,
} from "@/server/services/TimerService";
import { formatZoned, userTimeZone } from "@/server/timers/schedule";

export const TIMERS_EXTENSION_NAME = "timers";

function prompt(zone: string): string {
  return [
    "You can set timers that wake you later, for reminders, follow-ups and recurring work such as a daily summary. Use set_timer, list_timers and cancel_timer.",
    `Times are in the user's time zone, ${zone}. For a one-time timer, give at as a local time YYYY-MM-DDTHH:mm. For a recurring timer, give cron with 5 fields (minute, hour, day of month, month, day of week), such as 0 8 * * 1-5 for 08:00 on weekdays. Work out relative times such as "in 2 hours" from the time of the latest message.`,
    "Write the note as a complete instruction to your future self: what to do, for whom and why. When the timer fires, you may not remember this conversation.",
    "If a recurring task continues from its last run, for example to report only new emails, keep that state yourself, such as in a file under /persist, and say in the note where it is.",
    "A timer wakes you with a message that starts with [timer ID]. The user does not see it. Do the work, and send add_message only if the user should hear something. Text without add_message is not shown to the user. If there is nothing to tell, log activity as the activity rules say, then end your turn.",
    "A wake that says Late came after its due time, for example because the app was not running. Decide whether it still makes sense: skip an outdated reminder, or tell the user that it is late.",
    "For long recurring work, give the work to a subagent, so that you stay free to answer the user.",
  ].join("\n");
}

export function createTimersExtension(deps: {
  timer: Pick<TimerService, "create" | "update" | "delete" | "list">;
}) {
  return defineExtension({
    name: TIMERS_EXTENSION_NAME,
    sections: [section("timers", () => prompt(userTimeZone()))],
    tools: [
      defineTool({
        name: "set_timer",
        description:
          "Create a timer that wakes you with its note, or change one. Without id, create a timer with a note and either at or cron. With id, change only the fields you give.",
        parameters: Type.Object({
          id: Type.Optional(
            Type.String({
              minLength: 1,
              description: "The timer to change. Omit to create a timer.",
            }),
          ),
          note: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: TIMER_NOTE_MAX_LENGTH,
              description:
                "Instruction to your future self that you get when the timer fires.",
            }),
          ),
          at: Type.Optional(
            Type.String({
              description:
                "For a one-time timer: local time in the user's time zone, as YYYY-MM-DDTHH:mm.",
            }),
          ),
          cron: Type.Optional(
            Type.String({
              description:
                "For a recurring timer: 5-field cron schedule in the user's time zone, such as 0 8 * * *.",
            }),
          ),
        }),
        execute: (args) => {
          const input = { note: args.note, at: args.at, cron: args.cron };
          const result =
            args.id === undefined
              ? deps.timer.create(input)
              : deps.timer.update(args.id, input);
          if (result.isErr()) {
            return Promise.resolve(
              errorResult(errorText(result.error, args.id)),
            );
          }
          const verb = args.id === undefined ? "Set" : "Changed";
          return Promise.resolve(
            textResult(
              `${verb} timer ${result.value.id}.\n\n${describeTimer(result.value)}`,
            ),
          );
        },
      }),
      defineTool({
        name: "list_timers",
        description:
          "List your timers with their id, note, schedule and next run.",
        parameters: Type.Object({}),
        replay: "safe",
        execute: () => {
          const timers = deps.timer.list();
          return Promise.resolve(
            textResult(
              timers.length === 0
                ? "No timers."
                : timers.map(describeTimer).join("\n\n"),
            ),
          );
        },
      }),
      defineTool({
        name: "cancel_timer",
        description: "Delete a timer, so that it does not wake you again.",
        parameters: Type.Object({ id: Type.String({ minLength: 1 }) }),
        replay: "safe",
        execute: (args) => {
          const result = deps.timer.delete(args.id);
          return Promise.resolve(
            result.isErr()
              ? errorResult(errorText(result.error, args.id))
              : textResult(`Cancelled timer ${args.id}.`),
          );
        },
      }),
    ],
  });
}

function errorText(error: TimerError, id: string | undefined): string {
  switch (error.type) {
    case "INVALID_TIMER":
      return `${error.data.message} The timer was not changed.`;
    case "TOO_MANY_TIMERS":
      return `There are already ${String(TIMERS_MAX)} timers, the most the app keeps. Cancel timers you no longer need first.`;
    case "TIMER_NOT_FOUND":
      return `There is no timer with the id ${id ?? ""}. Use list_timers to see your timers.`;
  }
}

function describeTimer(timer: TimerDto): string {
  return [
    `ID: ${timer.id}`,
    `Schedule: ${describeSchedule(timer, timer.timeZone)}`,
    `Next run: ${formatZoned(timer.nextRunAt, timer.timeZone)}`,
    `Note: ${timer.note}`,
  ].join("\n");
}

function textResult(text: string): ToolExecutionResult {
  return { output: [{ type: "text", text }] };
}

function errorResult(text: string): ToolExecutionResult {
  return { isError: true, output: [{ type: "text", text }] };
}
