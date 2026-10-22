import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { OAuthConfiguration } from "../../src/definitions/oauth.defn.ts";
import { getPaths } from "../../src/server/paths.ts";
import { newSecretPlaceholder } from "../../src/server/secrets/SecretRuntime.ts";
import { DATA_DIR_FILE } from "../serverEnv.ts";

export function seedOAuth(
  options: {
    pending?: boolean;
    wildcard?: boolean;
    reveal?: boolean;
    accounts?: { name: string; granted: string[] }[];
  } = {},
) {
  const id = randomUUID();
  const key = `e2e-oauth-${randomBytes(5).toString("hex")}`;
  const description = `OAuth ${key}`;
  const now = Date.now();
  const configuration = OAuthConfiguration.parse({
    authorizationEndpoint: "https://consent.example.com/authorize",
    tokenEndpoint: "https://consent.example.com/token",
    clientAuth: "client_secret_post",
    apiHosts: options.wildcard ? ["*.example.com"] : ["api.example.com"],
    allowReveal: options.reveal ?? false,
  });
  const accounts = options.accounts ?? [];
  const database = new DatabaseSync(
    getPaths(readFileSync(DATA_DIR_FILE, "utf8")).appDatabaseFile,
  );
  try {
    database
      .prepare(
        `insert into oauth_integration (id, key, description, scopes, active_configuration, pending_configuration, client_id, encrypted_client_secret, revision, configuration_version, next_account_number, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, null, null, 1, 1, ?, ?, ?)`,
      )
      .run(
        id,
        key,
        description,
        JSON.stringify(["read", "write"]),
        options.pending ? null : JSON.stringify(configuration),
        options.pending ? JSON.stringify(configuration) : null,
        accounts.length + 1,
        now,
        now,
      );
    for (const [index, account] of accounts.entries()) {
      database
        .prepare(
          `insert into oauth_account (id, integration_id, number, placeholder, identity_key, name, needs_name, granted_scopes, encrypted_access_token, encrypted_refresh_token, expires_at, issued_at, status, revision, token_generation, created_at, updated_at)
         values (?, ?, ?, ?, null, ?, 0, ?, null, null, null, ?, 'reconnect', 1, 1, ?, ?)`,
        )
        .run(
          randomUUID(),
          id,
          index + 1,
          newSecretPlaceholder(),
          account.name,
          JSON.stringify(account.granted),
          now,
          now,
          now,
        );
    }
  } finally {
    database.close();
  }
  return { id, key, description };
}
