import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { PromptInput } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vite-plus/test";

import { ASSISTANT_EXTENSION_NAME } from "@/server/agent/assistantExtension";
import { createCoreExtension } from "@/server/agent/coreExtension";

function operatingModel(browserIdleStopSeconds: number) {
  const section = createCoreExtension({
    idleStopSeconds: 60,
    browserIdleStopSeconds,
    timeZone: () => "UTC",
  }).sections?.find((candidate) => candidate.key === "operating-model");
  const input = {
    agent: { extensions: [{ name: ASSISTANT_EXTENSION_NAME }] },
  } as unknown as PromptInput;
  return section?.render(input, BACKGROUND_CONTEXT);
}

describe("core extension", () => {
  it("keeps the browser open at least until the machine stops", () => {
    expect(operatingModel(0)).toContain("the browser stays open for a minute.");
    expect(operatingModel(600)).toContain(
      "the browser stays open for 10 minutes.",
    );
  });
});
