import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCHEMA_PUSH_TIMEOUT_MS = 60_000;

export async function pushSchema(dataDir: string): Promise<void> {
  const packageDir = fileURLToPath(new URL("../../..", import.meta.url));
  await new Promise<void>((resolve, reject) => {
    execFile(
      `${packageDir}node_modules/.bin/drizzle-kit`,
      ["push", "--force"],
      {
        cwd: packageDir,
        env: { ...process.env, DATA_DIR: dataDir },
        timeout: SCHEMA_PUSH_TIMEOUT_MS,
      },
      (error, _stdout, stderr) => {
        if (error) {
          reject(
            new Error(`Failed to push database schema\n${stderr}`, {
              cause: error,
            }),
          );
          return;
        }
        resolve();
      },
    );
  });
}
