import { pino } from "pino";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { AgentLiveStatusDto } from "@/definitions/agentStatus.defn";
import {
  AgentLiveStatusService,
  LIVE_STATUS_REFRESH_MS,
  LIVE_STATUS_RETRY_MS,
} from "@/server/services/AgentLiveStatusService";
import { agentStateStub } from "@/server/testUtils";

const status: AgentLiveStatusDto = {
  name: "flights",
  threadId: null,
  title: "Comparing flights",
  step: null,
  detail: null,
  startedAt: new Date("2026-01-01T00:00:00Z"),
  reporting: false,
  id: "flights",
};

describe("AgentLiveStatusService", () => {
  let current: AgentLiveStatusDto[];
  let reads: number;
  let fail: boolean;
  let work: () => void;
  let service: AgentLiveStatusService;

  beforeEach(() => {
    vi.useFakeTimers();
    current = [];
    reads = 0;
    fail = false;
    work = () => undefined;
    service = new AgentLiveStatusService({
      agent: {
        start: () => Promise.resolve(),
        submit: () => Promise.resolve({ status: "done" }),
        enqueue: () => Promise.resolve(),
        ...agentStateStub(),
        liveStatuses: () => {
          reads++;
          return fail
            ? Promise.reject(new Error("closed"))
            : Promise.resolve(current);
        },
        watchWork: (listener) => {
          work = listener;
          return () => {
            work = () => undefined;
          };
        },
        abortConversation: () => Promise.resolve(),
        abortTask: () => Promise.resolve(),
        close: () => Promise.resolve(),
      },
      logger: pino({ level: "silent" }),
      redactor: { redact: (text: string) => text } as never,
    });
  });

  afterEach(() => {
    service.stop();
    vi.useRealTimers();
  });

  it("joins changes that come close together and publishes only real changes", async () => {
    const seen: AgentLiveStatusDto[][] = [];
    service.watch((statuses) => seen.push(statuses));
    await service.start();
    expect(reads).toBe(1);

    current = [status];
    work();
    work();
    await vi.advanceTimersByTimeAsync(LIVE_STATUS_REFRESH_MS);
    expect(reads).toBe(2);
    expect(service.list()).toEqual([status]);

    current = [{ ...status }];
    work();
    await vi.advanceTimersByTimeAsync(LIVE_STATUS_REFRESH_MS);
    current = [];
    work();
    await vi.advanceTimersByTimeAsync(LIVE_STATUS_REFRESH_MS);
    expect(seen).toEqual([[], [status], []]);
  });

  it("lists nothing known until a read succeeds, and retries the first read", async () => {
    current = [status];
    fail = true;
    await service.start();
    expect(service.list()).toBeNull();

    fail = false;
    await vi.advanceTimersByTimeAsync(LIVE_STATUS_RETRY_MS);
    expect(service.list()).toEqual([status]);
  });

  it("keeps the last statuses when a read fails and stops watching", async () => {
    current = [status];
    await service.start();
    fail = true;
    await service.update();
    expect(service.list()).toEqual([status]);

    service.stop();
    work();
    await vi.advanceTimersByTimeAsync(LIVE_STATUS_REFRESH_MS);
    expect(reads).toBe(2);
  });
});
