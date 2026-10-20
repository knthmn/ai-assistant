import process from "node:process";

import type { Paths } from "../paths.ts";

export type GondolinStatePaths = Pick<
  Paths,
  "sandboxGondolinImages" | "sandboxGondolinHelpers" | "sandboxGondolinSessions"
>;

export function configureGondolinState(paths: GondolinStatePaths) {
  process.env["GONDOLIN_IMAGE_STORE"] = paths.sandboxGondolinImages;
  process.env["GONDOLIN_SANDBOX_HELPER_STORE"] = paths.sandboxGondolinHelpers;
  process.env["GONDOLIN_SESSIONS_DIR"] = paths.sandboxGondolinSessions;
}
