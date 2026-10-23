import { err, ok, type Result } from "neverthrow";
import type { Logger } from "pino";
import { v7 } from "uuid";

import type { AgentHarness } from "@/server/agent/agentHarness";
import { formatLocalTime } from "@/server/agent/formatLocalTime";
import { type Redactor, redactErrorForLog } from "@/server/agent/redaction";
import {
  type Sandbox,
  SandboxUnavailableError,
} from "@/server/sandbox/Sandbox";
import type { ActivityService } from "@/server/services/ActivityService";

export const KEEP_AWAKE_GRACE_MS = 10 * 60_000;
export const KEEP_AWAKE_EXPIRED_KIND = "keep-awake.expired";
export const KEEP_AWAKE_REASON_MAX_LENGTH = 200;

export type KeepAwakeLease = {
  id: string;
  reason: string;
  expiresAt: Date;
  state: "active" | "expiring";
};

export type KeepAwakeError =
  | { type: "INVALID_LEASE"; data: { message: string } }
  | { type: "MACHINE_UNAVAILABLE"; data: { message: string } };

export type KeepAwakeTarget = {
  agent: Pick<AgentHarness, "enqueue">;
  activity: Pick<ActivityService, "append">;
};

export type KeepAwakeDeps = {
  sandbox: Pick<Sandbox, "ensureRunning" | "keepAwake" | "onStop">;
  logger: Logger;
  redactor: Pick<Redactor, "redact">;
  maxMinutes: number;
  graceMs?: number;
};

export class KeepAwake {
  #target: KeepAwakeTarget | undefined;
  #lease: KeepAwakeLease | undefined;
  #release: (() => void) | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #closed = false;

  constructor(private readonly deps: KeepAwakeDeps) {
    deps.sandbox.onStop(() => {
      this.#onSandboxStop();
    });
  }

  public get maxMinutes(): number {
    return this.deps.maxMinutes;
  }

  public start(target: KeepAwakeTarget): void {
    if (this.#target !== undefined || this.#closed) return;
    this.#target = target;
  }

  public current(): KeepAwakeLease | undefined {
    return this.#lease === undefined ? undefined : { ...this.#lease };
  }

  public async keep(input: {
    minutes: number;
    reason: string;
  }): Promise<Result<KeepAwakeLease, KeepAwakeError>> {
    const reason = input.reason.trim();
    if (
      !Number.isInteger(input.minutes) ||
      input.minutes < 1 ||
      input.minutes > this.deps.maxMinutes
    ) {
      return invalid(
        `minutes must be a whole number from 1 to ${String(this.deps.maxMinutes)}.`,
      );
    }
    if (reason.length === 0 || reason.length > KEEP_AWAKE_REASON_MAX_LENGTH) {
      return invalid(
        `reason must have 1 to ${String(KEEP_AWAKE_REASON_MAX_LENGTH)} characters.`,
      );
    }
    if (this.#closed) {
      return unavailable("The app is shutting down.");
    }
    try {
      await this.deps.sandbox.ensureRunning();
    } catch (error) {
      if (error instanceof SandboxUnavailableError) {
        return unavailable(error.message);
      }
      throw error;
    }
    if (this.#closed) {
      return unavailable("The app is shutting down.");
    }
    const renewed = this.#lease !== undefined;
    this.#release ??= this.deps.sandbox.keepAwake();
    const lease: KeepAwakeLease = {
      id: v7(),
      reason,
      expiresAt: new Date(Date.now() + input.minutes * 60_000),
      state: "active",
    };
    this.#lease = lease;
    this.#arm(input.minutes * 60_000, () => {
      void this.#expire(lease);
    });
    this.#log(
      `${renewed ? "Renewed the keep-awake lease" : "Kept the machine awake"} until ${formatLocalTime(lease.expiresAt)}: ${reason}`,
    );
    return ok({ ...lease });
  }

  public release(): KeepAwakeLease | undefined {
    const lease = this.#lease;
    if (lease === undefined) return undefined;
    this.#end();
    this.#log(`Released the keep-awake lease: ${lease.reason}`);
    return lease;
  }

  public close(): Promise<void> {
    this.#closed = true;
    this.#target = undefined;
    this.#end();
    return Promise.resolve();
  }

  async #expire(lease: KeepAwakeLease): Promise<void> {
    if (this.#lease !== lease) return;
    lease.state = "expiring";
    const graceMs = this.deps.graceMs ?? KEEP_AWAKE_GRACE_MS;
    this.#arm(graceMs, () => {
      if (this.#lease !== lease) return;
      this.#end();
      this.#log(
        `The keep-awake lease ended; the machine can stop: ${lease.reason}`,
      );
    });
    this.#log(
      `The keep-awake lease expired; the agent can renew it: ${lease.reason}`,
    );
    const agent = this.#target?.agent;
    if (agent === undefined) return;
    try {
      await agent.enqueue({
        type: "input",
        content: wakeText(lease, graceMs),
        requestId: `keep-awake:${lease.id}:${String(lease.expiresAt.getTime())}`,
        whenBusy: "followUp",
        entry: {
          kind: KEEP_AWAKE_EXPIRED_KIND,
          data: { leaseId: lease.id, expiresAt: lease.expiresAt.getTime() },
        },
      });
    } catch (error) {
      this.deps.logger.error(
        { err: redactErrorForLog(this.deps.redactor, error) },
        "Could not wake the agent for the expired keep-awake lease",
      );
    }
  }

  #onSandboxStop(): void {
    const lease = this.#lease;
    if (lease === undefined) return;
    this.#end();
    this.#log(
      `The machine stopped; the keep-awake lease ended: ${lease.reason}`,
    );
  }

  #arm(delayMs: number, callback: () => void): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      callback();
    }, delayMs);
  }

  #end(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#lease = undefined;
    const release = this.#release;
    this.#release = undefined;
    release?.();
  }

  #log(text: string): void {
    const activity = this.#target?.activity;
    if (activity === undefined) return;
    const result = activity.append({ level: "info", text });
    if (result.isErr()) {
      this.deps.logger.warn(
        { error: result.error },
        "Could not log the keep-awake activity",
      );
    }
  }
}

function invalid(message: string): Result<never, KeepAwakeError> {
  return err({ type: "INVALID_LEASE", data: { message } });
}

function unavailable(message: string): Result<never, KeepAwakeError> {
  return err({ type: "MACHINE_UNAVAILABLE", data: { message } });
}

function wakeText(lease: KeepAwakeLease, graceMs: number): string {
  const minutes = Math.max(1, Math.round(graceMs / 60_000));
  return [
    `[${formatLocalTime(new Date(Date.now()))}]`,
    `[keep-awake] The lease "${lease.reason}" ended. The machine stops in about ${String(minutes)} ${minutes === 1 ? "minute" : "minutes"} unless you renew it with keep_machine_awake.`,
  ].join("\n");
}

declare global {
  var sharedKeepAwakes: Map<string, KeepAwake> | undefined;
}

export function getSharedKeepAwake(
  root: string,
  deps: KeepAwakeDeps,
): KeepAwake {
  globalThis.sharedKeepAwakes ??= new Map();
  let keepAwake = globalThis.sharedKeepAwakes.get(root);
  if (keepAwake === undefined) {
    keepAwake = new KeepAwake(deps);
    globalThis.sharedKeepAwakes.set(root, keepAwake);
  }
  return keepAwake;
}
