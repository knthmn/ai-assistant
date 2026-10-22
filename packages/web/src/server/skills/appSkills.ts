import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";

const bundled = import.meta.glob<string>("../../../skills/**/*", {
  query: "?raw",
  import: "default",
  eager: true,
});

export const APP_SKILL_FILES: Readonly<Record<string, string>> =
  Object.fromEntries(
    Object.entries(bundled).map(([path, content]) => [
      path.slice(path.indexOf("/skills/") + "/skills/".length),
      content,
    ]),
  );

export function installAppSkills(
  target: string,
  files: Readonly<Record<string, string>>,
): void {
  mkdirSync(target, { recursive: true, mode: 0o700 });
  for (const entry of readdirSync(target)) {
    rmSync(join(target, entry), { recursive: true, force: true });
  }
  for (const [relative, content] of Object.entries(files)) {
    const normalized = normalize(relative);
    if (normalized.startsWith("..") || normalized.startsWith(sep)) {
      throw new Error(
        `App skill file ${relative} is outside the skills folder`,
      );
    }
    const path = join(target, normalized);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const executable = normalized.split(sep)[1] === "scripts";
    writeFileSync(path, content, { mode: executable ? 0o700 : 0o600 });
  }
}
