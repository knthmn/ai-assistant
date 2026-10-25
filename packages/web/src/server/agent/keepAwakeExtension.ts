import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  section,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import type { Logger } from "pino";

import { describeDuration } from "@/server/agent/describeDuration";
import { formatLocalTime } from "@/server/agent/formatLocalTime";
import {
  type Sandbox,
  SandboxUnavailableError,
} from "@/server/sandbox/Sandbox";
import type { ActivityService } from "@/server/services/ActivityService";

export const KEEP_AWAKE_EXTENSION_NAME = "keep-awake";
const REASON_MAX_LENGTH = 200;

export function describeAwakeUntil(until: Date | undefined): string {
  return until === undefined
    ? "No keep-awake time is set."
    : `The machine stays awake until ${formatLocalTime(until)}, also when nothing uses it.`;
}

export function createKeepAwakeExtension(deps: {
  sandbox: Pick<Sandbox, "ensureRunning" | "awakeUntil" | "keepAwakeUntil">;
  activity: Pick<ActivityService, "append">;
  logger: Logger;
  idleStopSeconds: number;
  maxMinutes: number;
}) {
  const { sandbox, idleStopSeconds, maxMinutes } = deps;
  const idle = describeDuration(idleStopSeconds);
  const log = (text: string) => {
    const result = deps.activity.append({ level: "info", text });
    if (result.isErr()) {
      deps.logger.warn(
        { error: result.error },
        "Could not log the keep-awake activity",
      );
    }
  };
  return defineExtension({
    name: KEEP_AWAKE_EXTENSION_NAME,
    sections: [
      section("keep-awake", () => describeAwakeUntil(sandbox.awakeUntil())),
    ],
    tools: [
      defineTool({
        name: "keep_machine_awake",
        description: `Keep your machine running until the given minutes from now, also when nothing uses it, so that background work such as a long build, a download or a server continues. Without it, the machine stops ${idle} after its last use. A new call replaces the time. Nothing wakes you when the time ends: the machine then stops unless it was used in the last ${idle}. To check the work or to extend the time, set a timer with set_timer before the time ends. The time is lost when the app restarts. Call release_machine when the work is done.`,
        parameters: Type.Object({
          minutes: Type.Integer({
            minimum: 1,
            maximum: maxMinutes,
            description: "How long to keep the machine awake, from now.",
          }),
          reason: Type.String({
            minLength: 1,
            maxLength: REASON_MAX_LENGTH,
            description: "What runs in the background, such as a build.",
          }),
        }),
        execute: async (args) => {
          const reason = args.reason.trim();
          if (reason === "") {
            return errorResult(
              "reason must not be blank. The keep-awake time was not changed.",
            );
          }
          try {
            await sandbox.ensureRunning();
          } catch (error) {
            if (error instanceof SandboxUnavailableError) {
              const message = error.message.endsWith(".")
                ? error.message
                : `${error.message}.`;
              return errorResult(
                `${message} The keep-awake time was not changed.`,
              );
            }
            throw error;
          }
          const until = new Date(Date.now() + args.minutes * 60_000);
          sandbox.keepAwakeUntil(until);
          log(
            `Kept the machine awake until ${formatLocalTime(until)}: ${reason}`,
          );
          return textResult(
            `The machine stays awake until ${formatLocalTime(until)}.`,
          );
        },
      }),
      defineTool({
        name: "release_machine",
        description: `Clear the keep-awake time, so that the machine stops ${idle} after its last use.`,
        parameters: Type.Object({}),
        replay: "safe",
        execute: () => {
          if (sandbox.awakeUntil() === undefined) {
            return Promise.resolve(textResult("No keep-awake time was set."));
          }
          sandbox.keepAwakeUntil(undefined);
          log("Cleared the keep-awake time");
          return Promise.resolve(
            textResult(
              `Cleared the keep-awake time. The machine stops ${idle} after its last use.`,
            ),
          );
        },
      }),
    ],
  });
}

function textResult(text: string): ToolExecutionResult {
  return { output: [{ type: "text", text }] };
}

function errorResult(text: string): ToolExecutionResult {
  return { isError: true, output: [{ type: "text", text }] };
}
