import { err, ok } from "neverthrow";
import { describe, expect, it } from "vite-plus/test";

import { SecretRuntime } from "./SecretRuntime";

describe("SecretRuntime", () => {
  const runtime = new SecretRuntime();
  runtime.publish([
    {
      key: "notion",
      mode: "inject",
      hosts: ["api.notion.com"],
      placeholder: "AIA_SECRET_1",
      value: "real-notion",
    },
    {
      key: "anki",
      mode: "reveal",
      hosts: [],
      placeholder: "AIA_SECRET_2",
      value: "real-anki",
    },
    {
      key: "empty",
      mode: "reveal",
      hosts: [],
      placeholder: "AIA_SECRET_3",
      value: undefined,
    },
  ]);

  it("gives inject bindings a placeholder and reveal bindings the value", () => {
    expect(
      runtime.resolve({ NOTION_API_TOKEN: "notion", ANKI_PASSWORD: "anki" }),
    ).toEqual(
      ok({ NOTION_API_TOKEN: "AIA_SECRET_1", ANKI_PASSWORD: "real-anki" }),
    );
  });

  it("fails without a value or an unknown name", () => {
    expect(runtime.resolve({ A: "anki", B: "empty" })).toEqual(
      err({ type: "SECRET_UNSET", data: { key: "empty" } }),
    );
    expect(runtime.resolve({ A: "missing" })).toEqual(
      err({ type: "SECRET_UNKNOWN", data: { key: "missing" } }),
    );
  });

  it("notifies listeners and counts revisions", () => {
    const revision = runtime.revision;
    let calls = 0;
    const stop = runtime.onChange(() => {
      calls++;
    });

    runtime.publish(runtime.list());
    stop();
    runtime.publish(runtime.list());

    expect(calls).toBe(1);
    expect(runtime.revision).toBe(revision + 2);
  });
});
