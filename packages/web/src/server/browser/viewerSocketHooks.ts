import type { AwilixContainer } from "awilix";

import { getServerEnv } from "@/env";
import { createViewerSocketHooks } from "@/server/browser/viewerSocket";
import { createAppContainer } from "@/server/container";
import type { Cradle } from "@/server/cradle";
import { sharedEnv } from "@/shared-env";

let container: AwilixContainer<Cradle> | undefined;

export const viewerSocketHooks = createViewerSocketHooks({
  cradle: () => {
    container ??= createAppContainer(getServerEnv());
    return container.cradle;
  },
  appOrigin: new URL(sharedEnv.ORIGIN).origin,
});
