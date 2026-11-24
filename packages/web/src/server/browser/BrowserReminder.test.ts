import type { InputSubmissionDraft } from "@earendil-works/pi-durable";
import { pino } from "pino";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { createRedactor } from "@/server/agent/redaction";
import {
  BROWSER_REMINDER_CHECK_MS,
  BROWSER_REMINDER_MS,
  BrowserReminder,
} from "@/server/browser/BrowserReminder";
import type { Cradle } from "@/server/cradle";
import { SecretRuntime } from "@/server/secrets/SecretRuntime";

type Tab = { session: string | null; title: string; url: string };

describe("BrowserReminder", () => {
  let running: boolean;
  let viewer: boolean;
  let tabs: Tab[];
  let lastUsedMs: number | null;
  let commands: string[][];
  let inputs: InputSubmissionDraft[];
  let reminder: BrowserReminder;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-20T10:00:00Z"));
    running = true;
    viewer = false;
    tabs = [{ session: "a", title: "Mail", url: "https://mail.example/" }];
    lastUsedMs = Date.now();
    commands = [];
    inputs = [];
    const sandbox = {
      running: () =>
        running
          ? {
              ingress: undefined,
              imageDir: "/image",
              exec: (command: readonly string[]) => {
                commands.push([...command]);
                return Promise.resolve({
                  exitCode: 0,
                  stdout: JSON.stringify({ tabs, lastUsedMs }),
                  stderr: "",
                });
              },
            }
          : undefined,
      viewerOpen: () => viewer,
    } as unknown as Cradle["sandbox"];
    const agent = {
      enqueue: (draft: InputSubmissionDraft) => {
        inputs.push(draft);
        return Promise.resolve();
      },
    } as unknown as Cradle["agent"];
    reminder = new BrowserReminder({
      sandbox,
      agent,
      redactor: createRedactor(new SecretRuntime()),
      logger: pino({ level: "silent" }),
    });
    reminder.start();
  });

  afterEach(() => {
    reminder.stop();
    vi.useRealTimers();
  });

  it("reminds once about tabs unused for 2 hours, then waits 2 hours", async () => {
    await vi.advanceTimersByTimeAsync(BROWSER_REMINDER_MS - 1);
    expect(inputs).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(BROWSER_REMINDER_CHECK_MS);
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({
      type: "input",
      whenBusy: "followUp",
      requestId: expect.stringMatching(/^browser-tabs:\d+$/) as string,
      entry: { kind: "browser.tabs" },
    });
    expect(inputs[0]?.content).toContain(
      "- session a: Mail (https://mail.example/)",
    );

    await vi.advanceTimersByTimeAsync(
      BROWSER_REMINDER_MS - BROWSER_REMINDER_CHECK_MS,
    );
    expect(inputs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(BROWSER_REMINDER_CHECK_MS);
    expect(inputs).toHaveLength(2);
    expect(inputs[1]?.requestId).not.toBe(inputs[0]?.requestId);
  });

  it("does not remind while the viewer is open, without tabs, or when stopped", async () => {
    viewer = true;
    await vi.advanceTimersByTimeAsync(
      BROWSER_REMINDER_MS + BROWSER_REMINDER_CHECK_MS,
    );
    expect(inputs).toHaveLength(0);
    expect(commands).toHaveLength(0);

    viewer = false;
    tabs = [];
    await vi.advanceTimersByTimeAsync(BROWSER_REMINDER_CHECK_MS);
    expect(inputs).toHaveLength(0);

    running = false;
    tabs = [{ session: null, title: "x", url: "https://x.example/" }];
    await vi.advanceTimersByTimeAsync(BROWSER_REMINDER_CHECK_MS);
    expect(inputs).toHaveLength(0);
  });

  it("does not remind when the browser was used recently", async () => {
    await vi.advanceTimersByTimeAsync(
      BROWSER_REMINDER_MS - BROWSER_REMINDER_CHECK_MS,
    );
    lastUsedMs = Date.now();
    await vi.advanceTimersByTimeAsync(BROWSER_REMINDER_CHECK_MS * 2);
    expect(inputs).toHaveLength(0);
  });
});
