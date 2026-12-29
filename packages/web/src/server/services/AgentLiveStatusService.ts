import type { AgentLiveStatusDto } from "@/definitions/agentStatus.defn";
import { redactErrorForLog } from "@/server/agent/redaction";
import type { Cradle } from "@/server/cradle";

export const LIVE_STATUS_REFRESH_MS = 250;
export const LIVE_STATUS_RETRY_MS = 5000;

export class AgentLiveStatusService {
  #statuses: AgentLiveStatusDto[] | null = null;
  #listeners = new Set<(statuses: AgentLiveStatusDto[]) => void>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | undefined;
  #again = false;
  #unwatch: (() => void) | undefined;

  constructor(private deps: Pick<Cradle, "agent" | "logger" | "redactor">) {}

  public async start(): Promise<void> {
    this.#unwatch ??= this.deps.agent.watchWork(() => {
      this.refresh();
    });
    await this.update();
  }

  public stop() {
    this.#unwatch?.();
    this.#unwatch = undefined;
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  public list(): AgentLiveStatusDto[] | null {
    return this.#statuses;
  }

  public watch(listener: (statuses: AgentLiveStatusDto[]) => void) {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  public refresh(delay = LIVE_STATUS_REFRESH_MS) {
    if (this.#timer !== undefined) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.update();
    }, delay);
    this.#timer.unref();
  }

  public update(): Promise<void> {
    if (this.#running !== undefined) {
      this.#again = true;
      return this.#running;
    }
    this.#running = this.#readUntilCurrent().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  async #readUntilCurrent() {
    do {
      this.#again = false;
      await this.#read();
    } while (this.#again);
  }

  async #read() {
    let next: AgentLiveStatusDto[];
    try {
      next = await this.deps.agent.liveStatuses();
    } catch (error) {
      this.deps.logger.warn(
        { err: redactErrorForLog(this.deps.redactor, error) },
        "Could not read the live status of the agents",
      );
      if (this.#statuses === null && this.#unwatch !== undefined) {
        this.refresh(LIVE_STATUS_RETRY_MS);
      }
      return;
    }
    if (JSON.stringify(next) === JSON.stringify(this.#statuses)) return;
    this.#statuses = next;
    for (const listener of this.#listeners) listener(next);
  }
}
