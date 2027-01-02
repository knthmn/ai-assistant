import { call } from "@orpc/server";
import { describe, expect, it } from "vite-plus/test";

import { serverRouter } from "@/server/endpoints/server.router";
import { useTestDependencies } from "@/server/testUtils";

describe("serverRouter", () => {
  const { getContainer } = useTestDependencies();

  it("names the product without a session", async () => {
    await expect(
      call(serverRouter.info, undefined, {
        context: {
          headers: new Headers(),
          cradle: getContainer().cradle,
          resHeaders: new Headers(),
        },
      }),
    ).resolves.toEqual({ product: "ai-assistant" });
  });
});
