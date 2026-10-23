import type { InputSubmissionDraft } from "@earendil-works/pi-durable";
import { ok } from "neverthrow";
import { pino } from "pino";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  KEEP_AWAKE_EXPIRED_KIND,
  KEEP_AWAKE_GRACE_MS,
  KeepAwake,
} from "@/server/sandbox/KeepAwake";
import { SandboxUnavailableError } from "@/server/sandbox/Sandbox";

const START = new Date("2026-07-01T06:00:00Z");
const MINUTE = 60_000;

function fakeSandbox() {
  const stopListeners = new Set<() => void>();
  const sandbox = {
    awake: 0,
    boots: 0,
    unavailable: false,
    ensureRunning() {
      sandbox.boots++;
      return sandbox.unavailable
        ? Promise.reject(new SandboxUnavailableError("it failed to start"))
        : Promise.resolve({
            host: "127.0.0.1",
            port: 22,
            user: "root",
            identityFile: "/dev/null",
          });
    },
    keepAwake() {
      sandbox.awake++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        sandbox.awake--;
      };
    },
    onStop(listener: () => void) {
      stopListeners.add(listener);
      return () => stopListeners.delete(listener);
    },
    stop() {
      for (const listener of stopListeners) listener();
    },
  };
  return sandbox;
}

function fakeTarget() {
  const wakes: InputSubmissionDraft[] = [];
  const logged: string[] = [];
  let failEnqueue = false;
  return {
    wakes,
    logged,
    failNextEnqueue() {
      failEnqueue = true;
    },
    agent: {
      enqueue(draft: InputSubmissionDraft) {
        if (failEnqueue) {
          failEnqueue = false;
          return Promise.reject(new Error("agent down"));
        }
        wakes.push(draft);
        return Promise.resolve();
      },
    },
    activity: {
      append(input: { text: string }) {
        logged.push(input.text);
        return ok({} as never);
      },
    },
  };
}

describe("KeepAwake", () => {
  let sandbox: ReturnType<typeof fakeSandbox>;
  let target: ReturnType<typeof fakeTarget>;
  let keepAwake: KeepAwake;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    sandbox = fakeSandbox();
    target = fakeTarget();
    keepAwake = new KeepAwake({
      sandbox,
      logger: pino({ level: "silent" }),
      redactor: { redact: (text) => text },
      maxMinutes: 120,
    });
    keepAwake.start({ agent: target.agent, activity: target.activity });
  });

  afterEach(async () => {
    await keepAwake.close();
    vi.useRealTimers();
  });

  it("starts the machine and keeps it awake with one handle, also when renewed", async () => {
    const first = await keepAwake.keep({ minutes: 30, reason: " build " });
    expect(first._unsafeUnwrap()).toMatchObject({
      reason: "build",
      expiresAt: new Date(START.getTime() + 30 * MINUTE),
      state: "active",
    });

    const second = await keepAwake.keep({ minutes: 60, reason: "dev server" });

    expect(sandbox.boots).toBe(2);
    expect(sandbox.awake).toBe(1);
    expect(keepAwake.current()).toMatchObject({
      reason: "dev server",
      expiresAt: new Date(START.getTime() + 60 * MINUTE),
    });
    expect(second._unsafeUnwrap().id).not.toBe(first._unsafeUnwrap().id);
    expect(target.logged).toHaveLength(2);
    expect(target.logged[0]).toMatch(
      /^Kept the machine awake until .*: build$/,
    );
    expect(target.logged[1]).toMatch(/^Renewed the keep-awake lease until /);
  });

  it.each([
    [{ minutes: 0, reason: "x" }],
    [{ minutes: 121, reason: "x" }],
    [{ minutes: 1.5, reason: "x" }],
    [{ minutes: 5, reason: "  " }],
    [{ minutes: 5, reason: "x".repeat(201) }],
  ])("rejects an invalid lease %o", async (input) => {
    const result = await keepAwake.keep(input);

    expect(result._unsafeUnwrapErr().type).toBe("INVALID_LEASE");
    expect(sandbox.boots).toBe(0);
    expect(sandbox.awake).toBe(0);
  });

  it("does not keep the machine awake when it cannot start", async () => {
    sandbox.unavailable = true;

    const result = await keepAwake.keep({ minutes: 5, reason: "build" });

    expect(result._unsafeUnwrapErr()).toEqual({
      type: "MACHINE_UNAVAILABLE",
      data: { message: "The sandbox is unavailable: it failed to start" },
    });
    expect(sandbox.awake).toBe(0);
    expect(keepAwake.current()).toBeUndefined();
  });

  it("releases the lease", async () => {
    await keepAwake.keep({ minutes: 5, reason: "build" });

    expect(keepAwake.release()?.reason).toBe("build");
    expect(sandbox.awake).toBe(0);
    expect(keepAwake.current()).toBeUndefined();
    expect(keepAwake.release()).toBeUndefined();
    expect(target.logged.at(-1)).toBe("Released the keep-awake lease: build");

    await vi.advanceTimersByTimeAsync(10 * MINUTE + KEEP_AWAKE_GRACE_MS);
    expect(target.wakes).toEqual([]);
  });

  it("wakes the agent at expiry and keeps the machine awake for the grace period", async () => {
    const lease = (
      await keepAwake.keep({ minutes: 5, reason: "build" })
    )._unsafeUnwrap();

    await vi.advanceTimersByTimeAsync(5 * MINUTE);

    expect(target.wakes).toEqual([
      {
        type: "input",
        content: expect.stringContaining(
          '[keep-awake] The lease "build" ended. The machine stops in about 10 minutes unless you renew it with keep_machine_awake.',
        ) as string,
        requestId: `keep-awake:${lease.id}:${String(lease.expiresAt.getTime())}`,
        whenBusy: "followUp",
        entry: {
          kind: KEEP_AWAKE_EXPIRED_KIND,
          data: { leaseId: lease.id, expiresAt: lease.expiresAt.getTime() },
        },
      },
    ]);
    expect(keepAwake.current()?.state).toBe("expiring");
    expect(sandbox.awake).toBe(1);

    await vi.advanceTimersByTimeAsync(KEEP_AWAKE_GRACE_MS);

    expect(sandbox.awake).toBe(0);
    expect(keepAwake.current()).toBeUndefined();
    expect(target.logged.at(-1)).toBe(
      "The keep-awake lease ended; the machine can stop: build",
    );
  });

  it("renews an expiring lease without a gap", async () => {
    await keepAwake.keep({ minutes: 5, reason: "build" });
    await vi.advanceTimersByTimeAsync(5 * MINUTE);

    await keepAwake.keep({ minutes: 30, reason: "build, part 2" });
    await vi.advanceTimersByTimeAsync(KEEP_AWAKE_GRACE_MS);

    expect(sandbox.awake).toBe(1);
    expect(keepAwake.current()).toMatchObject({
      reason: "build, part 2",
      state: "active",
    });
  });

  it("still ends the lease after the grace period when the wake fails", async () => {
    target.failNextEnqueue();
    await keepAwake.keep({ minutes: 5, reason: "build" });

    await vi.advanceTimersByTimeAsync(5 * MINUTE + KEEP_AWAKE_GRACE_MS);

    expect(target.wakes).toEqual([]);
    expect(sandbox.awake).toBe(0);
  });

  it("ends the lease without a wake when the machine stops", async () => {
    await keepAwake.keep({ minutes: 5, reason: "build" });

    sandbox.stop();
    await vi.advanceTimersByTimeAsync(5 * MINUTE + KEEP_AWAKE_GRACE_MS);

    expect(keepAwake.current()).toBeUndefined();
    expect(sandbox.awake).toBe(0);
    expect(target.wakes).toEqual([]);
    expect(target.logged.at(-1)).toBe(
      "The machine stopped; the keep-awake lease ended: build",
    );
  });

  it("stops the timers and refuses new leases after close", async () => {
    await keepAwake.keep({ minutes: 5, reason: "build" });

    await keepAwake.close();
    await vi.advanceTimersByTimeAsync(5 * MINUTE + KEEP_AWAKE_GRACE_MS);

    expect(target.wakes).toEqual([]);
    expect(sandbox.awake).toBe(0);
    expect(
      (await keepAwake.keep({ minutes: 5, reason: "build" }))._unsafeUnwrapErr()
        .type,
    ).toBe("MACHINE_UNAVAILABLE");
  });
});
