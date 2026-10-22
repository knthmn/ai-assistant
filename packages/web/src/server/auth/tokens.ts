import { createHash, randomBytes } from "node:crypto";

import { type AnyRelations, lt, lte } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";

import {
  passkeyTable,
  sessionTable,
  setupTokenTable,
} from "../database/auth.schema.ts";

export type AuthDatabase = Pick<
  NodeSQLiteDatabase<AnyRelations>,
  "insert" | "delete" | "transaction"
>;

export const SETUP_TOKEN_LIFETIME_MS = 15 * 60 * 1000;
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export function createToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createSetupToken(database: AuthDatabase): string {
  const token = createToken();
  const now = Date.now();
  database
    .delete(setupTokenTable)
    .where(lt(setupTokenTable.expiresAt, new Date(now)))
    .run();
  database
    .insert(setupTokenTable)
    .values({
      id: hashToken(token),
      expiresAt: new Date(now + SETUP_TOKEN_LIFETIME_MS),
    })
    .run();
  return token;
}

export function createSession(database: Pick<AuthDatabase, "insert">): string {
  const token = createToken();
  database
    .insert(sessionTable)
    .values({
      id: hashToken(token),
      expiresAt: new Date(Date.now() + SESSION_LIFETIME_MS),
    })
    .run();
  return token;
}

export function revokeAll(
  database: AuthDatabase,
  options: { passkeys: boolean },
): { sessions: number; passkeys: number; setupTokens: number } {
  return database.transaction((tx) => {
    const sessions = Number(tx.delete(sessionTable).run().changes);
    const setupTokens = Number(tx.delete(setupTokenTable).run().changes);
    const passkeys = options.passkeys
      ? Number(tx.delete(passkeyTable).run().changes)
      : 0;
    return { sessions, passkeys, setupTokens };
  });
}

export function deleteExpiredSessions(
  database: Pick<AuthDatabase, "delete">,
): void {
  database
    .delete(sessionTable)
    .where(lte(sessionTable.expiresAt, new Date()))
    .run();
}
