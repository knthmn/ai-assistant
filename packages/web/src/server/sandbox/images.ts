import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Paths } from "../paths.ts";

export const SPECIAL_MODES_FILE = "special-modes.txt";
export const VIEWER_CLIENT_DIR = "viewer-client";

type SpecialMode = { mode: string; path: string };

type ImagePaths = Pick<Paths, "sandboxImages" | "sandboxCurrentImageFile">;

export function imageDirectory(paths: ImagePaths, buildId: string): string {
  return join(paths.sandboxImages, buildId);
}

export function imageExists(paths: ImagePaths, buildId: string): boolean {
  return existsSync(join(imageDirectory(paths, buildId), "manifest.json"));
}

export function viewerClientDirectory(imageDir: string): string {
  return join(imageDir, VIEWER_CLIENT_DIR);
}

export function readCurrentImage(paths: ImagePaths): string | undefined {
  if (!existsSync(paths.sandboxCurrentImageFile)) {
    return undefined;
  }
  const buildId = readFileSync(paths.sandboxCurrentImageFile, "utf8").trim();
  return buildId === "" ? undefined : buildId;
}

export function parseSpecialModes(text: string): SpecialMode[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) => {
      const match = /^([0-7]{3,4}) (\/[\w.+/-]+)$/.exec(line);
      if (match?.[1] === undefined || match[2] === undefined) {
        throw new Error(`Invalid special mode line: ${line}`);
      }
      return { mode: match[1], path: match[2] };
    });
}

export function readSpecialModes(imageDir: string): SpecialMode[] {
  const file = join(imageDir, SPECIAL_MODES_FILE);
  return existsSync(file) ? parseSpecialModes(readFileSync(file, "utf8")) : [];
}
