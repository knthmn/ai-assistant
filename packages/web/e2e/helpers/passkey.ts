import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

import type { Page } from "@playwright/test";

import { DATA_DIR_FILE, SERVER_URL } from "../serverEnv.ts";

const packageDir = fileURLToPath(new URL("../..", import.meta.url));

export const signedOut = { cookies: [], origins: [] };

export function createSetupLink(): string {
  const output = execFileSync(
    process.execPath,
    ["src/server/auth/passkeyCli.ts", "add"],
    {
      cwd: packageDir,
      encoding: "utf8",
      env: {
        ...process.env,
        DATA_DIR: readFileSync(`${packageDir}${DATA_DIR_FILE}`, "utf8"),
        VITE_ORIGIN: SERVER_URL,
      },
    },
  );
  const link = output.trim().split("\n").at(-1);
  if (link?.startsWith(SERVER_URL) !== true) {
    throw new Error(`No setup link in: ${output}`);
  }
  return link;
}

export async function addVirtualAuthenticator(page: Page) {
  const session = await page.context().newCDPSession(page);
  await session.send("WebAuthn.enable");
  await session.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

export async function registerPasskey(page: Page) {
  await page.goto(createSetupLink());
  await page.getByRole("button", { name: "Create passkey" }).click();
  await page.getByRole("textbox", { name: "Message" }).waitFor();
}
