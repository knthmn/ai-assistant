import { definePlugin } from "nitro";

import { getServerEnv } from "@/env";
import { createAppContainer } from "@/server/container";

export default definePlugin((nitroApp) => {
  const container = createAppContainer(getServerEnv());
  void container.cradle.assistant.start();
  nitroApp.hooks.hook("close", async () => {
    await container.cradle.agent.close();
  });
});
