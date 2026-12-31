import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolPark,
} from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { activityLevels } from "@/definitions/activity.defn";
import { createActivityExtension } from "@/server/agent/activityExtension";
import { useTestDependencies } from "@/server/testUtils";

describe("activity extension", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function setup() {
    const extension = createActivityExtension({
      activity: getContainer().cradle.activity,
      thread: getContainer().cradle.thread,
    });
    const log = extension.tools?.find((tool) => tool.name === "log_activity");
    const search = extension.tools?.find(
      (tool) => tool.name === "activity_search",
    );
    if (log === undefined || search === undefined) {
      throw new Error("activity extension incomplete");
    }
    return { log, search };
  }

  function api(taskId: number, sessionId = "session") {
    return {
      taskId,
      conversationId: 0,
      snapshot: () => Promise.resolve({ sessionId }),
    } as unknown as ToolExecutionApi;
  }

  function entries() {
    return getContainer().cradle.activity.list({
      cursor: undefined,
      limit: 100,
      minLevel: "verbose",
    }).entries;
  }

  function output(toolResult: ToolExecutionResult | ToolPark) {
    return toolResult.output
      ?.flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("");
  }

  it.each(activityLevels)("stores %s activity", async (level) => {
    const { log } = setup();

    await log.execute(
      { level, text: `${level} result`, thread: "none" },
      api(entries().length + 1),
      BACKGROUND_CONTEXT,
    );

    expect(entries()).toContainEqual(
      expect.objectContaining({ level, text: `${level} result` }),
    );
  });

  it("stores a replayed log call once and does not terminate the run", async () => {
    const { log } = setup();

    const first = await log.execute(
      { level: "info", text: "Completed", thread: "none" },
      api(7),
      BACKGROUND_CONTEXT,
    );
    const replay = await log.execute(
      { level: "failure", text: "Changed replay", thread: "none" },
      api(7),
      BACKGROUND_CONTEXT,
    );

    expect(entries()).toHaveLength(1);
    expect(entries()[0]).toMatchObject({
      level: "info",
      text: "Completed",
    });
    expect(output(replay)).toBe(output(first));
    expect(first.control).toBeUndefined();
    expect(log.replay).toBe("safe");
  });

  it("stores the thread of the work and rejects an unknown one", async () => {
    const { log } = setup();
    const thread = getContainer().cradle.thread.create({ title: "Flights" });

    await log.execute(
      { level: "info", text: "Compared flights", thread: thread.id },
      api(1),
      BACKGROUND_CONTEXT,
    );
    await log.execute(
      { level: "info", text: "Weekly check", thread: "none" },
      api(2),
      BACKGROUND_CONTEXT,
    );
    const unknown = await log.execute(
      {
        level: "info",
        text: "Lost",
        thread: "00000000-0000-4000-8000-000000000009",
      },
      api(3),
      BACKGROUND_CONTEXT,
    );

    expect(entries().map((entry) => entry.threadId)).toEqual([null, thread.id]);
    expect(unknown.isError).toBe(true);
    expect(output(unknown)).toContain("The thread does not exist");
  });

  it("stores one entry per session for the same task", async () => {
    const { log } = setup();

    await log.execute(
      { level: "info", text: "First session", thread: "none" },
      api(8, "first"),
      BACKGROUND_CONTEXT,
    );
    await log.execute(
      { level: "info", text: "Second session", thread: "none" },
      api(8, "second"),
      BACKGROUND_CONTEXT,
    );

    expect(entries().map((entry) => entry.text)).toEqual([
      "Second session",
      "First session",
    ]);
  });

  it("searches all levels and shows level, time and id", async () => {
    const { activity } = getContainer().cradle;
    const normal = activity
      .append({
        level: "warning",
        text: "Electricity bill was partly processed",
      })
      ._unsafeUnwrap();
    const verbose = activity
      .append({
        level: "verbose",
        text: "Electricity receipt needed no action",
      })
      ._unsafeUnwrap();
    const { search } = setup();

    const result = await search.execute(
      { query: "electricity", limit: 10 },
      api(9),
      BACKGROUND_CONTEXT,
    );
    const text = output(result);

    expect(text).toContain(normal.id);
    expect(text).toContain(verbose.id);
    expect(text).toContain("[warning]");
    expect(text).toContain("[verbose]");
    expect(text).toMatch(/\[\d{4}-\d{2}-\d{2} \d{2}:\d{2} [+-]\d{2}:\d{2}\]/);
  });

  it("searches only entries at or above the minimum level", async () => {
    const { activity } = getContainer().cradle;
    const warning = activity
      .append({
        level: "warning",
        text: "Invoice import partly failed",
      })
      ._unsafeUnwrap();
    const failure = activity
      .append({
        level: "failure",
        text: "Invoice import stopped",
      })
      ._unsafeUnwrap();
    const info = activity
      .append({
        level: "info",
        text: "Invoice import completed",
      })
      ._unsafeUnwrap();
    const { search } = setup();

    const text = output(
      await search.execute(
        { query: "invoice", minLevel: "warning", limit: 10 },
        api(10),
        BACKGROUND_CONTEXT,
      ),
    );

    expect(text).toContain(warning.id);
    expect(text).toContain(failure.id);
    expect(text).not.toContain(info.id);
    expect(text).not.toContain("[info]");
  });
});
