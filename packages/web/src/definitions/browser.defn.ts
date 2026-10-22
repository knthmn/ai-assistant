import * as z from "zod";

export const BROWSER_STATUS_POLL_MS = 5_000;
export const VIEWER_PATH_PREFIX = "/api/browser/viewer/";
export const VIEWER_SOCKET_PATH = `${VIEWER_PATH_PREFIX}websockify`;
export const VIEWER_GUARD_FILE = "viewer-guard.js";
export const MAX_VIEWER_MESSAGE_BYTES = 1024 * 1024;

export const BrowserStatusDto = z.object({
  running: z.boolean(),
});
export type BrowserStatusDto = z.infer<typeof BrowserStatusDto>;
