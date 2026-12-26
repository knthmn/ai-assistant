import { BACKGROUND_INPUT_WHEN_BUSY } from "@/server/agent/inputOrder";
import { redactErrorForLog } from "@/server/agent/redaction";
import { formatBrowserReminderInput } from "@/server/browser/browserReminderInput";
import type { Cradle } from "@/server/cradle";
import { readBrowserTabs } from "@/server/sandbox/browserDesktop";

export const BROWSER_REMINDER_MS = 2 * 60 * 60_000;
export const BROWSER_REMINDER_CHECK_MS = 10 * 60_000;
const BROWSER_TABS_INPUT_KIND = "browser.tabs";

export class BrowserReminder {
  #timer: ReturnType<typeof setInterval> | undefined;
  #lastReminderMs: number | undefined;
  #checking = false;

  constructor(
    private deps: Pick<Cradle, "sandbox" | "agent" | "redactor" | "logger">,
  ) {}

  public start(): void {
    if (this.#timer !== undefined) return;
    this.#timer = setInterval(() => {
      void this.check();
    }, BROWSER_REMINDER_CHECK_MS);
    this.#timer.unref();
  }

  public stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  public async check(): Promise<void> {
    if (this.#checking) return;
    this.#checking = true;
    try {
      await this.#check();
    } catch (error) {
      this.deps.logger.warn(
        { err: redactErrorForLog(this.deps.redactor, error) },
        "Could not check the open browser tabs",
      );
    } finally {
      this.#checking = false;
    }
  }

  async #check() {
    const { sandbox, agent, redactor } = this.deps;
    const running = sandbox.running();
    if (running === undefined || sandbox.viewerOpen()) return;
    if (
      this.#lastReminderMs !== undefined &&
      Date.now() - this.#lastReminderMs < BROWSER_REMINDER_MS
    ) {
      return;
    }
    const { tabs, lastUsedMs } = await readBrowserTabs(running);
    const now = Date.now();
    if (tabs.length === 0 || lastUsedMs === null) return;
    const unusedMs = now - lastUsedMs;
    if (unusedMs < BROWSER_REMINDER_MS || sandbox.viewerOpen()) return;
    this.#lastReminderMs = now;
    await agent.enqueue({
      type: "input",
      content: redactor.redact(formatBrowserReminderInput(tabs, unusedMs)),
      requestId: `browser-tabs:${String(now)}`,
      whenBusy: BACKGROUND_INPUT_WHEN_BUSY,
      entry: { kind: BROWSER_TABS_INPUT_KIND, data: { tabs: tabs.length } },
    });
  }
}
