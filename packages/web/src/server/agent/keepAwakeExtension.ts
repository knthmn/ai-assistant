import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  section,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";

import { formatLocalTime } from "@/server/agent/formatLocalTime";
import { describeDuration } from "@/server/agent/machineExtension";
import {
  KEEP_AWAKE_REASON_MAX_LENGTH,
  type KeepAwake,
  type KeepAwakeError,
  type KeepAwakeLease,
} from "@/server/sandbox/KeepAwake";

export const KEEP_AWAKE_EXTENSION_NAME = "keep-awake";

function guide(idleStopSeconds: number, maxMinutes: number): string {
  return [
    `To keep background work running on your machine, such as a long build, a download or a server, call keep_machine_awake with the minutes you need (at most ${String(maxMinutes)}) and a short reason. Otherwise the machine stops ${describeDuration(idleStopSeconds)} after its last use.`,
    "Call keep_machine_awake again to renew the lease or to change its time. Call release_machine when the work is done.",
    "When the lease ends, you get a message that starts with [keep-awake]. The user does not see it. Check the work: renew the lease if it still runs, otherwise end your turn.",
    "A lease ends when the app restarts, and the machine's processes stop with it. Keep results in /persist.",
  ].join("\n");
}

function describeLease(lease: KeepAwakeLease | undefined): string {
  if (lease === undefined) return "No keep-awake lease is active.";
  return lease.state === "active"
    ? `A keep-awake lease is active until ${formatLocalTime(lease.expiresAt)}. Reason: ${lease.reason}`
    : `The keep-awake lease ended at ${formatLocalTime(lease.expiresAt)}. The machine stops soon unless you renew it. Reason: ${lease.reason}`;
}

export function createKeepAwakeExtension(deps: {
  keepAwake: Pick<KeepAwake, "maxMinutes" | "keep" | "release" | "current">;
  idleStopSeconds: number;
}) {
  const { keepAwake, idleStopSeconds } = deps;
  return defineExtension({
    name: KEEP_AWAKE_EXTENSION_NAME,
    sections: [
      section("keep-awake-use", () =>
        guide(idleStopSeconds, keepAwake.maxMinutes),
      ),
      section("keep-awake", () => describeLease(keepAwake.current())),
    ],
    tools: [
      defineTool({
        name: "keep_machine_awake",
        description:
          "Keep your machine running for the given minutes, so that background work continues. Replaces the current lease.",
        parameters: Type.Object({
          minutes: Type.Integer({
            minimum: 1,
            maximum: keepAwake.maxMinutes,
            description: "How long to keep the machine awake, from now.",
          }),
          reason: Type.String({
            minLength: 1,
            maxLength: KEEP_AWAKE_REASON_MAX_LENGTH,
            description: "What runs in the background, such as a build.",
          }),
        }),
        execute: async (args) => {
          const result = await keepAwake.keep(args);
          return result.isErr()
            ? errorResult(errorText(result.error))
            : textResult(
                `The machine stays awake until ${formatLocalTime(result.value.expiresAt)}.`,
              );
        },
      }),
      defineTool({
        name: "release_machine",
        description:
          "End the keep-awake lease, so that the machine can stop when it is not used.",
        parameters: Type.Object({}),
        replay: "safe",
        execute: () =>
          Promise.resolve(
            textResult(
              keepAwake.release() === undefined
                ? "No keep-awake lease was active."
                : `Released the keep-awake lease. The machine stops ${describeDuration(idleStopSeconds)} after its last use.`,
            ),
          ),
      }),
    ],
  });
}

function errorText(error: KeepAwakeError): string {
  const message = error.data.message.endsWith(".")
    ? error.data.message
    : `${error.data.message}.`;
  return `${message} The lease was not changed.`;
}

function textResult(text: string): ToolExecutionResult {
  return { output: [{ type: "text", text }] };
}

function errorResult(text: string): ToolExecutionResult {
  return { isError: true, output: [{ type: "text", text }] };
}
