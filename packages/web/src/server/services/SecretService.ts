import { asc, count, eq } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import {
  findSecretValueProblem,
  SECRET_GROUP_MAX_LENGTH,
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_KEY_PATTERN,
  type SecretDto,
  type SecretMode,
  type SecretRevisionInput,
  type SecretValueInput,
  type SecretValueProblem,
} from "@/definitions/secret.defn";
import type { Cradle } from "@/server/cradle";
import { secretTable } from "@/server/database/secret.schema";
import { normalizeSecretHost, SECRET_HOSTS_MAX } from "@/server/secrets/hosts";
import {
  type ActiveSecret,
  newSecretPlaceholder,
} from "@/server/secrets/SecretRuntime";

export const SECRETS_MAX = 100;

type SecretRow = typeof secretTable.$inferSelect;

type SecretDeclareInput = {
  key: string;
  description?: string | undefined;
  mode: SecretMode;
  hosts: readonly string[];
  group?: string | undefined;
};

export type SecretDeclareOutcome =
  | "created"
  | "updated"
  | "unchanged"
  | "proposed"
  | "proposal-cancelled";

type SecretDeclareError =
  | { type: "INVALID_SECRET"; data: { message: string } }
  | { type: "TOO_MANY_SECRETS" };

type SecretRevisionError =
  | { type: "SECRET_NOT_FOUND" }
  | { type: "SECRET_CHANGED" };
type SecretReviewError = SecretRevisionError | { type: "NO_PENDING_CHANGE" };
type SecretValueError =
  | SecretRevisionError
  | { type: "INVALID_SECRET_VALUE"; data: { problem: SecretValueProblem } };

type NoPendingChange = { type: "NO_PENDING_CHANGE" };

export class SecretService {
  constructor(private deps: Cradle) {}

  public list(): SecretDto[] {
    return this.#rows().map(toDto);
  }

  public declare(
    input: SecretDeclareInput,
  ): Result<
    { secret: SecretDto; outcome: SecretDeclareOutcome },
    SecretDeclareError
  > {
    const policy = validatePolicy(input);
    if (policy.isErr()) return err(policy.error);
    const { mode, hosts } = policy.value;
    const group = input.group?.trim();
    const description = input.description?.trim();
    if (
      description !== undefined &&
      description.length > SECRET_DESCRIPTION_MAX_LENGTH
    ) {
      return err({
        type: "INVALID_SECRET",
        data: {
          message: `A description has at most ${String(SECRET_DESCRIPTION_MAX_LENGTH)} characters.`,
        },
      });
    }
    if (group !== undefined && group.length > SECRET_GROUP_MAX_LENGTH) {
      return err({
        type: "INVALID_SECRET",
        data: {
          message: `A group name has at most ${String(SECRET_GROUP_MAX_LENGTH)} characters.`,
        },
      });
    }
    const { database } = this.deps;

    const result = database.transaction(
      (
        tx,
      ): Result<
        { row: SecretRow; outcome: SecretDeclareOutcome; changed: boolean },
        SecretDeclareError
      > => {
        const existing = tx
          .select()
          .from(secretTable)
          .where(eq(secretTable.key, input.key))
          .get();
        const now = new Date();

        if (existing === undefined) {
          const total =
            tx.select({ total: count() }).from(secretTable).get()?.total ?? 0;
          if (total >= SECRETS_MAX) {
            return err({ type: "TOO_MANY_SECRETS" });
          }
          const row = tx
            .insert(secretTable)
            .values({
              id: v7(),
              key: input.key,
              description: description ?? "",
              group: group ?? "",
              mode,
              hosts,
              placeholder: newSecretPlaceholder(),
              revision: 1,
              updatedAt: now,
            })
            .returning()
            .get();
          return ok({ row, outcome: "created", changed: true });
        }

        const pending = pendingPolicy(existing);
        let changes: Partial<SecretRow> = {};
        let outcome: SecretDeclareOutcome = "unchanged";
        if (samePolicy(existing, { mode, hosts })) {
          if (pending !== null) {
            changes = { pendingMode: null, pendingHosts: null };
            outcome = "proposal-cancelled";
          }
        } else if (existing.encryptedValue === null) {
          changes = { mode, hosts, pendingMode: null, pendingHosts: null };
          outcome = "updated";
        } else if (pending !== null && samePolicy(pending, { mode, hosts })) {
          outcome = "proposed";
        } else {
          changes = { pendingMode: mode, pendingHosts: hosts };
          outcome = "proposed";
        }
        const labels: Partial<SecretRow> = {
          ...(group !== undefined && group !== existing.group ? { group } : {}),
          ...(description !== undefined && description !== existing.description
            ? { description }
            : {}),
        };
        if (Object.keys(labels).length > 0) {
          changes = { ...changes, ...labels };
          if (outcome === "unchanged") outcome = "updated";
        }
        if (Object.keys(changes).length === 0) {
          return ok({ row: existing, outcome, changed: false });
        }
        const row = tx
          .update(secretTable)
          .set({ ...changes, revision: existing.revision + 1, updatedAt: now })
          .where(eq(secretTable.id, existing.id))
          .returning()
          .get();
        return ok({ row, outcome, changed: true });
      },
    );

    return result.map(({ row, outcome, changed }) => {
      if (changed) this.publish();
      return { secret: toDto(row), outcome };
    });
  }

  public setValue(
    input: SecretValueInput,
  ): Result<SecretDto, SecretValueError> {
    const problem = findSecretValueProblem(input.value);
    if (problem !== undefined) {
      return err({ type: "INVALID_SECRET_VALUE", data: { problem } });
    }
    return this.#change<never>(input, (row) =>
      ok({
        encryptedValue: this.deps.secretCipher.encrypt(
          input.value,
          identity(row),
        ),
        valueSetAt: new Date(),
      }),
    );
  }

  public deleteValue(
    input: SecretRevisionInput,
  ): Result<SecretDto, SecretRevisionError> {
    return this.#change<never>(input, () =>
      ok({
        encryptedValue: null,
        valueSetAt: null,
        pendingMode: null,
        pendingHosts: null,
      }),
    );
  }

  public approve(
    input: SecretRevisionInput,
  ): Result<SecretDto, SecretReviewError> {
    return this.#change(input, (row) => {
      const pending = pendingPolicy(row);
      if (pending === null) return err(noPendingChange);
      return ok({
        mode: pending.mode,
        hosts: pending.hosts,
        pendingMode: null,
        pendingHosts: null,
      });
    });
  }

  public reject(
    input: SecretRevisionInput,
  ): Result<SecretDto, SecretReviewError> {
    return this.#change(input, (row) =>
      pendingPolicy(row) === null
        ? err(noPendingChange)
        : ok({ pendingMode: null, pendingHosts: null }),
    );
  }

  public publish(): void {
    const { secretCipher, secretRuntime } = this.deps;
    const secrets: ActiveSecret[] = this.#rows().map((row) => ({
      key: row.key,
      mode: row.mode,
      hosts: row.hosts,
      placeholder: row.placeholder,
      value:
        row.encryptedValue === null
          ? undefined
          : secretCipher.decrypt(row.encryptedValue, identity(row)),
    }));
    secretRuntime.publish(secrets);
  }

  #rows(): SecretRow[] {
    return this.deps.database
      .select()
      .from(secretTable)
      .orderBy(asc(secretTable.key))
      .all();
  }

  #change<E extends NoPendingChange = NoPendingChange>(
    input: SecretRevisionInput,
    plan: (row: SecretRow) => Result<Partial<SecretRow>, E>,
  ): Result<SecretDto, SecretRevisionError | E> {
    const result = this.deps.database.transaction(
      (tx): Result<SecretRow, SecretRevisionError | E> => {
        const row = tx
          .select()
          .from(secretTable)
          .where(eq(secretTable.id, input.id))
          .get();
        if (row === undefined) return err({ type: "SECRET_NOT_FOUND" });
        if (row.revision !== input.revision) {
          return err({ type: "SECRET_CHANGED" });
        }
        const planned = plan(row);
        if (planned.isErr()) return err(planned.error);
        return ok(
          tx
            .update(secretTable)
            .set({
              ...planned.value,
              revision: row.revision + 1,
              updatedAt: new Date(),
            })
            .where(eq(secretTable.id, row.id))
            .returning()
            .get(),
        );
      },
    );
    return result.map((row) => {
      this.publish();
      return toDto(row);
    });
  }
}

const noPendingChange: NoPendingChange = { type: "NO_PENDING_CHANGE" };

function identity(row: Pick<SecretRow, "id" | "key">): string {
  return `${row.id}\0${row.key}`;
}

function validatePolicy(
  input: SecretDeclareInput,
): Result<{ mode: SecretMode; hosts: string[] }, SecretDeclareError> {
  const invalid = (message: string) =>
    err({ type: "INVALID_SECRET" as const, data: { message } });
  if (!SECRET_KEY_PATTERN.test(input.key)) {
    return invalid(
      "A secret key has 1 to 64 letters, digits, dots, dashes or underscores, and starts with a letter or digit.",
    );
  }
  if (input.mode === "reveal") {
    return input.hosts.length === 0
      ? ok({ mode: "reveal", hosts: [] })
      : invalid("A reveal secret has no hosts.");
  }
  if (input.hosts.length === 0) {
    return invalid("An inject secret needs at least one host.");
  }
  if (input.hosts.length > SECRET_HOSTS_MAX) {
    return invalid(
      `An inject secret has at most ${String(SECRET_HOSTS_MAX)} hosts.`,
    );
  }
  const hosts = new Set<string>();
  for (const host of input.hosts) {
    const normalized = normalizeSecretHost(host);
    if (normalized === undefined) {
      return invalid(
        `${host} is not an exact host name. Use a name such as api.example.com, without a scheme, port, path, wildcard or IP address.`,
      );
    }
    hosts.add(normalized);
  }
  return ok({ mode: "inject", hosts: [...hosts].sort() });
}

function pendingPolicy(
  row: SecretRow,
): { mode: SecretMode; hosts: string[] } | null {
  return row.pendingMode === null
    ? null
    : { mode: row.pendingMode, hosts: row.pendingHosts ?? [] };
}

function samePolicy(
  a: { mode: SecretMode; hosts: readonly string[] },
  b: { mode: SecretMode; hosts: readonly string[] },
): boolean {
  return (
    a.mode === b.mode &&
    a.hosts.length === b.hosts.length &&
    a.hosts.every((host, index) => host === b.hosts[index])
  );
}

function toDto(row: SecretRow): SecretDto {
  return {
    id: row.id,
    revision: row.revision,
    key: row.key,
    description: row.description,
    group: row.group,
    mode: row.mode,
    hosts: row.hosts,
    valueSet: row.encryptedValue !== null,
    valueSetAt: row.valueSetAt,
    pending: pendingPolicy(row),
  };
}
