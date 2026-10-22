import { defineWebSocketHandler } from "nitro";

import { viewerSocketHooks } from "@/server/browser/viewerSocketHooks";

export default defineWebSocketHandler(viewerSocketHooks);
