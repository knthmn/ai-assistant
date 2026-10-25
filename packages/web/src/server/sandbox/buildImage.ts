import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { ensureDataDirectories, getPaths } from "../paths.ts";
import { configureGondolinState } from "./gondolinState.ts";
import {
  imageDirectory,
  parseSpecialModes,
  readCurrentImage,
  SPECIAL_MODES_FILE,
  VIEWER_CLIENT_DIR,
} from "./images.ts";

const IMAGE_TAG = "ai-assistant-sandbox:latest";
const VIEWER_CLIENT_STAGE = "kasmvnc";
const VIEWER_CLIENT_TAG = "ai-assistant-sandbox-viewer:latest";
const VIEWER_CLIENT_SOURCE = "/viewer-client";
const dockerContext = fileURLToPath(
  new URL("../../../sandbox", import.meta.url),
);

const dataDir = process.env["DATA_DIR"];
if (dataDir === undefined || dataDir === "") {
  throw new Error("DATA_DIR must be set to build the sandbox image");
}

const paths = getPaths(dataDir);
ensureDataDirectories(paths);
const workDir = mkdtempSync(join(paths.sandboxTemp, "sandbox-build-"));
process.on("exit", () => {
  rmSync(workDir, { recursive: true, force: true });
});
process.env["XDG_CACHE_HOME"] = paths.sandboxLocal;
process.env["TMPDIR"] = workDir;
configureGondolinState(paths);
const { buildAssets, getDefaultArch } =
  await import("@earendil-works/gondolin");

function print(line: string) {
  process.stdout.write(`${line}\n`);
}

const arch = getDefaultArch();
const platform = arch === "aarch64" ? "linux/arm64" : "linux/amd64";

print(`Building ${IMAGE_TAG} for ${platform}`);
execFileSync(
  "docker",
  ["build", "--platform", platform, "-t", IMAGE_TAG, dockerContext],
  { stdio: "inherit" },
);
execFileSync(
  "docker",
  [
    "build",
    "--platform",
    platform,
    "--target",
    VIEWER_CLIENT_STAGE,
    "-t",
    VIEWER_CLIENT_TAG,
    dockerContext,
  ],
  { stdio: "inherit" },
);

const specialModes = execFileSync(
  "docker",
  [
    "run",
    "--rm",
    "--platform",
    platform,
    "--entrypoint",
    "find",
    IMAGE_TAG,
    "/",
    "-xdev",
    "-type",
    "f",
    "-perm",
    "/6000",
    "-exec",
    "stat",
    "-c",
    "%a %n",
    "{}",
    "+",
  ],
  { encoding: "utf8" },
);
parseSpecialModes(specialModes);

const outputDir = join(workDir, "assets");
const result = await buildAssets(
  {
    arch,
    distro: "alpine",
    oci: { image: IMAGE_TAG, platform, pullPolicy: "never" },
    rootfs: { label: "gondolin-root" },
  },
  { outputDir, workDir: join(workDir, "work") },
);
const buildId = result.manifest.buildId;
if (buildId === undefined) {
  throw new Error("The guest image has no build ID");
}
writeFileSync(join(outputDir, SPECIAL_MODES_FILE), specialModes);

const container = execFileSync(
  "docker",
  ["create", "--platform", platform, VIEWER_CLIENT_TAG],
  { encoding: "utf8" },
).trim();
try {
  execFileSync(
    "docker",
    [
      "cp",
      `${container}:${VIEWER_CLIENT_SOURCE}`,
      join(outputDir, VIEWER_CLIENT_DIR),
    ],
    { stdio: "inherit" },
  );
} finally {
  execFileSync("docker", ["rm", container], { stdio: "ignore" });
}

const target = imageDirectory(paths, buildId);
if (existsSync(target)) {
  print(`Image ${buildId} already exists`);
} else {
  mkdirSync(paths.sandboxImages, { recursive: true });
  renameSync(outputDir, target);
  print(`Built image ${buildId}`);
}

const previous = readCurrentImage(paths);
writeFileSync(paths.sandboxCurrentImageFile, `${buildId}\n`);
if (previous !== undefined && previous !== buildId) {
  print(
    `A saved sandbox keeps its old image. Delete ${paths.sandboxRootDisk} while the server is stopped to start fresh from the new image.`,
  );
}
