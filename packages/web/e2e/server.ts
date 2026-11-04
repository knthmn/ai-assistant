import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { pushSchema } from "../src/server/database/pushSchema.ts";
import {
  DATA_DIR_FILE,
  E2E_ANDROID_APP,
  SERVER_PORT,
  SERVER_URL,
} from "./serverEnv.ts";

const mode = process.argv[2];
if (mode !== "dev" && mode !== "prod") {
  throw new Error("Usage: node e2e/server.ts <dev|prod>");
}

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const vp = `${packageDir}node_modules/.bin/vp`;

let server: ChildProcess | undefined;
let dataDir: string | undefined;
let stopping = false;

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => void stop(0));
}

const nodeEnv = mode === "prod" ? "production" : "development";

try {
  if (mode === "prod") {
    await run(vp, ["build"], { ...process.env, NODE_ENV: nodeEnv });
  }

  dataDir = await mkdtemp(join(tmpdir(), "ai-assistant-e2e-"));
  await pushSchema(dataDir);
  const configDir = join(dataDir, "persist", "config");
  await mkdir(configDir, { recursive: true });
  await writeFile(
    join(configDir, "config.json"),
    JSON.stringify({
      nativeApps: { android: [E2E_ANDROID_APP] },
      linkPreviews: { enabled: false },
    }),
  );
  const dataDirFile = join(packageDir, DATA_DIR_FILE);
  await mkdir(dirname(dataDirFile), { recursive: true });
  await writeFile(dataDirFile, dataDir);

  const env = {
    ...process.env,
    DATA_DIR: dataDir,
    NODE_ENV: nodeEnv,
    PORT: String(SERVER_PORT),
    NITRO_PORT: String(SERVER_PORT),
    ORIGIN: SERVER_URL,
    SECRETS_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  };

  if (!stopping) {
    server = spawn(
      mode === "prod" ? process.execPath : vp,
      mode === "prod" ? [".output/server/index.mjs"] : ["dev"],
      { cwd: packageDir, stdio: "inherit", env },
    );
    server.once("error", () => void stop(1));
    server.once("exit", () => void stop(1));
  }
} catch (error) {
  if (!stopping) {
    await removeDataDir();
    throw error;
  }
}

async function stop(exitCode: number) {
  if (stopping) return;
  stopping = true;
  if (
    server?.pid !== undefined &&
    server.exitCode === null &&
    server.signalCode === null
  ) {
    const exited = once(server, "exit");
    server.kill("SIGTERM");
    await exited;
  }
  await removeDataDir();
  process.exit(exitCode);
}

async function removeDataDir() {
  if (dataDir !== undefined) {
    await rm(join(packageDir, DATA_DIR_FILE), { force: true });
    await rm(dataDir, { recursive: true, force: true });
  }
}

async function run(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(command, args, {
    cwd: packageDir,
    stdio: "inherit",
    env,
  });
  const [code] = (await once(child, "exit")) as [number | null];
  if (code !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited with ${String(code)}`);
  }
}
