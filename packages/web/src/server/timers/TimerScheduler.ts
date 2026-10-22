import type { Logger } from "pino";

import { type Redactor, redactErrorForLog } from "@/server/agent/redaction";

export const TIMER_CHECK_MAX_MS = 60_000;

export type TimerSource = {
  nextDue(): Date | undefined;
  fireDue(options: { startedAt: Date }): Promise<void>;
  reconcileZone(): void;
};

export class TimerScheduler {
  #timers: TimerSource | undefined;
  #startedAt = new Date(0);
  #handle: ReturnType<typeof setTimeout> | undefined;
  #round: Promise<boolean> | undefined;
  #closed = false;

  constructor(
    private deps: { logger: Logger; redactor: Pick<Redactor, "redact"> },
  ) {}

  public start(timers: TimerSource): void {
    if (this.#timers !== undefined || this.#closed) return;
    this.#timers = timers;
    this.#startedAt = new Date();
    try {
      timers.reconcileZone();
    } catch (error) {
      this.#logError(error, "Could not update the timers to the time zone");
    }
    this.#arm();
  }

  public poke(): void {
    if (this.#round !== undefined) return;
    this.#arm();
  }

  public async close(): Promise<void> {
    this.#closed = true;
    clearTimeout(this.#handle);
    this.#handle = undefined;
    await this.#round;
  }

  #arm(retryInMs?: number): void {
    clearTimeout(this.#handle);
    this.#handle = undefined;
    const timers = this.#timers;
    if (timers === undefined || this.#closed) return;
    let delay = retryInMs ?? TIMER_CHECK_MAX_MS;
    if (retryInMs === undefined) {
      try {
        const next = timers.nextDue();
        if (next !== undefined) {
          delay = Math.min(
            Math.max(next.getTime() - Date.now(), 0),
            TIMER_CHECK_MAX_MS,
          );
        }
      } catch (error) {
        this.#logError(error, "Could not read the next timer");
      }
    }
    this.#handle = setTimeout(() => {
      this.#handle = undefined;
      const round = this.#run(timers);
      this.#round = round;
      void round.then((ok) => {
        this.#round = undefined;
        this.#arm(ok ? undefined : TIMER_CHECK_MAX_MS);
      });
    }, delay);
    this.#handle.unref();
  }

  async #run(timers: TimerSource): Promise<boolean> {
    try {
      await timers.fireDue({ startedAt: this.#startedAt });
      return true;
    } catch (error) {
      this.#logError(error, "Could not wake the agent for a timer");
      return false;
    }
  }

  #logError(error: unknown, message: string) {
    this.deps.logger.error(
      { err: redactErrorForLog(this.deps.redactor, error) },
      message,
    );
  }
}

declare global {
  var sharedTimerSchedulers: Map<string, TimerScheduler> | undefined;
}

export function getSharedTimerScheduler(
  key: string,
  deps: { logger: Logger; redactor: Pick<Redactor, "redact"> },
): TimerScheduler {
  globalThis.sharedTimerSchedulers ??= new Map();
  let scheduler = globalThis.sharedTimerSchedulers.get(key);
  if (scheduler === undefined) {
    scheduler = new TimerScheduler(deps);
    globalThis.sharedTimerSchedulers.set(key, scheduler);
  }
  return scheduler;
}
