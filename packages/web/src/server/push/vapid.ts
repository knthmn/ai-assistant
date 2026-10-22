import { randomUUID } from "node:crypto";
import { linkSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import webpush from "web-push";
import * as z from "zod";

import type { Paths } from "@/server/paths";

const StoredVapidKeys = z.strictObject({
  vapidPublicKey: z.string().min(1),
  vapidPrivateKey: z.string().min(1),
});

export type VapidKeys = { publicKey: string; privateKey: string };

export function loadVapidKeys(paths: Pick<Paths, "pushConfigFile">): VapidKeys {
  const file = paths.pushConfigFile;
  const existing = readKeys(file);
  if (existing !== undefined) return existing;

  const keys = webpush.generateVAPIDKeys();
  const temporary = join(
    dirname(file),
    `.${basename(file)}.${process.pid}.${randomUUID()}.tmp`,
  );
  writeFileSync(
    temporary,
    `${JSON.stringify({ vapidPublicKey: keys.publicKey, vapidPrivateKey: keys.privateKey }, null, 2)}\n`,
    { mode: 0o600, flag: "wx" },
  );
  try {
    linkSync(temporary, file);
  } catch (error) {
    if (!isExisting(error)) throw error;
  } finally {
    unlinkSync(temporary);
  }
  const stored = readKeys(file);
  if (stored === undefined) {
    throw new Error(`Push config file ${file} could not be created`);
  }
  return stored;
}

export function vapidSubject(origin: string): string {
  return new URL(origin).protocol === "https:"
    ? origin
    : "mailto:ai-assistant@localhost";
}

function readKeys(file: string): VapidKeys | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
  const parsed = StoredVapidKeys.safeParse(JSON.parse(text));
  if (!parsed.success) {
    throw new Error(`Push config file ${file} is invalid`);
  }
  return {
    publicKey: parsed.data.vapidPublicKey,
    privateKey: parsed.data.vapidPrivateKey,
  };
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function isExisting(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}
