import { definePlugin } from "nitro";

import { getServerEnv } from "@/env";
import { prepareDataDirectory } from "@/server/container";

export default definePlugin(() => {
  prepareDataDirectory(getServerEnv());
});
