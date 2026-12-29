import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { Value } from "typebox/value";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createWatchExtension } from "@/server/agent/watchExtension";
import { OAuthTestHttp } from "@/server/oauth/oauthLifecycleTestUtils";
import { useTestDependencies } from "@/server/testUtils";
import {
  FakeGmail,
  seedGoogleConnection,
} from "@/server/watches/watchTestUtils";

type WatchArgs = { action: "create" | "update" | "list" | "delete" } & Record<
  string,
  unknown
>;

describe("watch tool", () => {
  const http = new OAuthTestHttp();
  const { getContainer, nukeAppState } = useTestDependencies({
    oauthHttp: http.http,
  });
  afterEach(async () => {
    await getContainer().cradle.watchCheck.whenIdle();
    nukeAppState();
  });
  async function run(args: WatchArgs) {
    const { watch } = getContainer().cradle;
    const tool = createWatchExtension({ watch }).tools?.[0];
    if (tool === undefined) throw new Error("Missing tool");
    const result = await tool.execute(
      args,
      {} as ToolExecutionApi,
      BACKGROUND_CONTEXT,
    );
    const block = result.output?.[0];
    return {
      isError: result.isError ?? false,
      text: block?.type === "text" ? block.text : "",
    };
  }

  it("rejects a singular folder instead of silently watching Inbox", () => {
    const { watch } = getContainer().cradle;
    const tool = createWatchExtension({ watch }).tools?.[0];
    if (!tool) throw new Error("Missing tool");
    const input = {
      action: "create",
      connection: "google/1",
      name: "Trips",
      instruction: "Check.",
    };
    expect(Value.Check(tool.parameters, { ...input, folder: "Travel" })).toBe(
      false,
    );
    expect(
      Value.Check(tool.parameters, { ...input, folders: ["Travel"] }),
    ).toBe(true);
  });

  it("creates, lists, changes and deletes a watch", async () => {
    http.handler = new FakeGmail().handler;
    const { cradle } = getContainer();
    seedGoogleConnection(cradle);
    const created = await run({
      action: "create",
      connection: "google/1",
      name: "Trips",
      instruction: "Check my calendar.",
      folders: ["Travel", "Label_1", "Spam"],
      from: ["Airline.example"],
    });
    expect(created.text).toContain(
      "folders: Travel or Spam\nfrom: airline.example",
    );
    const id = cradle.watch.list().watches[0]?.id;

    const changed = await run({
      action: "update",
      id,
      from: [],
      folders: ["Trash"],
    });
    expect(changed.text).toContain("folders: Trash");
    expect(cradle.watch.list().watches[0]?.filters).toHaveProperty("folders", [
      { name: "Trash", kind: "trash" },
    ]);
    expect(changed.text).not.toContain("from:");
    expect((await run({ action: "list" })).text).toContain(`id: ${String(id)}`);
    expect(await run({ action: "delete", id })).toEqual({
      isError: false,
      text: 'Deleted the watch "Trips".',
    });
    expect((await run({ action: "list" })).text).toBe("No watches.");
  });

  it("explains what is missing or cannot change", async () => {
    const failed = async (args: WatchArgs) => {
      const result = await run(args);
      expect(result.isError).toBe(true);
      return result.text;
    };
    expect(await failed({ action: "create" })).toContain("list_connections");
    expect(
      await failed({ action: "update", id: "x", connection: "google/2" }),
    ).toContain("cannot change");
    expect(await failed({ action: "delete", id: "x" })).toContain("no watch");
  });
});
