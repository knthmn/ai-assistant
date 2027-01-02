// @vitest-environment node

import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { messageChangeTable } from "@/server/database/message.schema";
import { useTestDependencies } from "@/server/testUtils";

describe("logMessageChanges", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(nukeAppState);

  function append(text: string) {
    return getContainer().cradle.message.append({
      author: "user",
      level: "normal",
      text,
    });
  }

  it("keeps one row per message with a growing revision", () => {
    const { database, message } = getContainer().cradle;
    const first = append("first");
    const second = append("second");
    const before = message.revision();

    message.markRead([first.id]);

    expect(
      database
        .select()
        .from(messageChangeTable)
        .orderBy(messageChangeTable.revision)
        .all()
        .map((change) => change.messageId),
    ).toEqual([second.id, first.id]);
    expect(message.revision()).toBeGreaterThan(before);
  });

  it("finds replies through an index", () => {
    const plan = getContainer().cradle.database.all<{ detail: string }>(
      sql`explain query plan select id from message where id in ('a') or reply_to_id in ('a')`,
    );

    expect(plan.map((step) => step.detail).join("\n")).not.toContain("SCAN");
  });
});
