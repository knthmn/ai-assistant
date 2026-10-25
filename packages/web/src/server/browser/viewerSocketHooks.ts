import type { AwilixContainer } from "awilix";

import { getServerEnv } from "@/env";
import { createViewerSocketHooks } from "@/server/browser/viewerSocket";
import { createAppContainer } from "@/server/container";
import type { Cradle } from "@/server/cradle";

const env = getServerEnv();
let container: AwilixContainer<Cradle> | undefined;

export const viewerSocketHooks = createViewerSocketHooks({
  cradle: () => {
    container ??= createAppContainer(env);
    return container.cradle;
  },
  appOrigin: new URL(env.ORIGIN).origin,
});
