import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";

import { TIMER_NOTE_MAX_LENGTH, type TimerDto } from "@/definitions/timer.defn";
import { DOCS_VM_DIR, WORKSPACE_VM_DIR } from "@/server/sandbox/vmPaths";
import {
  describeSchedule,
  type TimerError,
  TIMERS_MAX,
  type TimerService,
} from "@/server/services/TimerService";
import { formatZoned } from "@/server/timers/schedule";

export const TIMERS_EXTENSION_NAME = "timers";

export function createTimersExtension(deps: {
  timer: Pick<TimerService, "create" | "update" | "delete" | "list">;
}) {
  return defineExtension({
    name: TIMERS_EXTENSION_NAME,
    tools: [
      defineTool({
        name: "set_timer",
        description: `Create a timer that wakes you with its note, or change one. Without id, create a timer with a note and either at or cron. With id, change only the fields you give. Work out relative times from the time of the latest input. ${DOCS_VM_DIR}/features/timers.md describes late wakes and limits.`,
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
              description: `A complete instruction to your future self: what to do, for whom and why. You may not remember this conversation when the timer fires. For recurring work that continues from its last run, keep the state in a file under ${WORKSPACE_VM_DIR} and say where it is.`,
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
