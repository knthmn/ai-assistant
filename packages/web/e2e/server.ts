import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { SERVER_PORT, SERVER_URL } from "./serverEnv.ts";

const mode = process.argv[2];
if (mode !== "dev" && mode !== "prod") {
  throw new Error("Usage: node e2e/server.ts <dev|prod>");
}

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const vp = `${packageDir}node_modules/.bin/vp`;

let server: ChildProcess | undefined;
let stopping = false;

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => void stop(0));
}

const nodeEnv = mode === "prod" ? "production" : "development";

try {
  if (mode === "prod") {
    await run(vp, ["build"], {
      ...process.env,
      NODE_ENV: nodeEnv,
      VITE_ORIGIN: SERVER_URL,
    });
  }

  const env = {
    ...process.env,
    NODE_ENV: nodeEnv,
    PORT: String(SERVER_PORT),
    NITRO_PORT: String(SERVER_PORT),
    VITE_ORIGIN: SERVER_URL,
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
  process.exit(exitCode);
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
