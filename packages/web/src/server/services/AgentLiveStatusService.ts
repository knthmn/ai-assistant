import type { AgentLiveStatusDto } from "@/definitions/agentStatus.defn";
import type { Cradle } from "@/server/cradle";

export const LIVE_STATUS_REFRESH_MS = 250;

export class AgentLiveStatusService {
  #statuses: AgentLiveStatusDto[] = [];
  #listeners = new Set<(statuses: AgentLiveStatusDto[]) => void>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | undefined;
  #again = false;
  #unwatch: (() => void) | undefined;

  constructor(private deps: Pick<Cradle, "agent" | "chatEvents" | "logger">) {}

  public start() {
    this.#unwatch ??= this.deps.agent.watchWork(() => {
      this.refresh();
    });
    this.refresh();
  }

  public stop() {
    this.#unwatch?.();
    this.#unwatch = undefined;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  public list(): AgentLiveStatusDto[] {
    return this.#statuses;
  }

  public get(name: string): AgentLiveStatusDto | undefined {
    return this.#statuses.find((status) => status.name === name);
  }

  public withoutThread(): number {
    return this.#statuses.filter((status) => status.threadId === null).length;
  }

  public watch(listener: (statuses: AgentLiveStatusDto[]) => void) {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  public refresh() {
    if (this.#timer !== undefined) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.update();
    }, LIVE_STATUS_REFRESH_MS);
    this.#timer.unref?.();
  }

  public async update(): Promise<void> {
    if (this.#running !== undefined) {
      this.#again = true;
      return this.#running;
    }
    this.#running = this.#read();
    try {
      await this.#running;
    } finally {
      this.#running = undefined;
    }
    if (this.#again) {
      this.#again = false;
      await this.update();
    }
  }

  async #read() {
    let next: AgentLiveStatusDto[];
    try {
      next = await this.deps.agent.liveStatuses();
    } catch (error) {
      this.deps.logger.warn(
        { err: error },
        "Could not read the live status of the agents",
      );
      return;
    }
    if (sameStatuses(next, this.#statuses)) return;
    this.#statuses = next;
    this.deps.chatEvents.publish("chat", { type: "agents", agents: next });
    for (const listener of this.#listeners) listener(next);
  }
}

function sameStatuses(
  a: readonly AgentLiveStatusDto[],
  b: readonly AgentLiveStatusDto[],
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
