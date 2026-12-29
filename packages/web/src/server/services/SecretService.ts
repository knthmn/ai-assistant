import { asc, count, eq } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import {
  secretHostCovered,
  findSecretValueProblem,
  SECRET_GROUP_MAX_LENGTH,
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_KEY_PATTERN,
  type SecretDto,
  type SecretMode,
  type SecretProposal,
  type SecretRevisionInput,
  type SecretValueInput,
  type SecretValueProblem,
} from "@/definitions/secret.defn";
import type { Cradle } from "@/server/cradle";
import {
  secretTable,
  retiredSecretKeyTable,
} from "@/server/database/secret.schema";
import { normalizeSecretHost, SECRET_HOSTS_MAX } from "@/server/secrets/hosts";
import {
  type ActiveSecret,
  newSecretPlaceholder,
} from "@/server/secrets/SecretRuntime";

export const SECRETS_MAX = 100;

type SecretRow = typeof secretTable.$inferSelect;

type SecretDeclareInput = {
  key: string;
  newKey?: string | undefined;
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
  | "updated-and-withdrawn"
  | "proposal-cancelled";

type InvalidSecret = { type: "INVALID_SECRET"; data: { message: string } };
type SecretDeclareError = InvalidSecret | { type: "TOO_MANY_SECRETS" };

type SecretRevisionError =
  | { type: "SECRET_NOT_FOUND" }
  | { type: "SECRET_CHANGED" };
type SecretReviewError = SecretRevisionError | { type: "NO_PENDING_CHANGE" };
type SecretValueError =
  | SecretRevisionError
  | { type: "INVALID_SECRET_VALUE"; data: { problem: SecretValueProblem } };

const keyError =
  "A secret key has 1 to 64 letters, digits, dots, dashes or underscores, and starts with a letter or digit.";
const cleared = { pending: null, encryptedProposal: null };
function invalid(message: string) {
  return err<never, InvalidSecret>({
    type: "INVALID_SECRET",
    data: { message },
  });
}

function proposal(row: SecretRow): SecretProposal {
  return {
    key: row.key,
    mode: row.mode,
    hosts: row.hosts,
    description: row.description,
    group: row.group,
    delete: false,
    source: null,
  };
}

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

        const key = input.newKey ?? input.key;
        if (existing === undefined && input.newKey !== undefined)
          return invalid("The secret to rename does not exist.");
        if (existing?.key !== key) {
          if (!SECRET_KEY_PATTERN.test(key)) return invalid(keyError);
          if (
            tx
              .select()
              .from(retiredSecretKeyTable)
              .where(eq(retiredSecretKeyTable.key, key))
              .get() !== undefined ||
            tx
              .select()
              .from(secretTable)
              .all()
              .some(
                (row) =>
                  row.key === key ||
                  (row.pending?.key === key && row.id !== existing?.id),
              )
          )
            return invalid("That key is in use, reserved or retired.");
        }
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

        const proposed: SecretProposal = {
          key,
          mode,
          hosts,
          group: group ?? existing.group,
          description: description ?? existing.description,
          delete: false,
          source: null,
        };
        const renamed = key !== existing.key;
        const needsApproval =
          existing.encryptedValue !== null &&
          (renamed ||
            existing.mode !== mode ||
            hosts.some((host) => !secretHostCovered(host, existing.hosts)));
        const unchanged = sameDeclaration(existing, proposed);
        if (unchanged && existing.pending === null)
          return ok({ row: existing, outcome: "unchanged", changed: false });
        if (
          needsApproval &&
          existing.pending !== null &&
          sameDeclaration(existing.pending, proposed)
        )
          return ok({ row: existing, outcome: "proposed", changed: false });
        if (
          existing.pending?.source != null ||
          existing.pending?.delete === true
        )
          return invalid(
            "Withdraw the pending request before editing this secret.",
          );
        if (renamed && !needsApproval)
          tx.insert(retiredSecretKeyTable).values({ key: existing.key }).run();
        const changes = needsApproval
          ? { pending: proposed }
          : {
              ...declaration(proposed),
              ...cleared,
              ...(renamed ? { placeholder: newSecretPlaceholder() } : {}),
            };
        const outcome = needsApproval
          ? "proposed"
          : unchanged
            ? "proposal-cancelled"
            : existing.pending === null
              ? "updated"
              : "updated-and-withdrawn";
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

  public remove(key: string): Result<SecretDto | null, InvalidSecret> {
    const result = this.deps.database.transaction(
      (tx): Result<SecretRow | null, InvalidSecret> => {
        const row = tx
          .select()
          .from(secretTable)
          .where(eq(secretTable.key, key))
          .get();
        if (row === undefined) return invalid("The secret does not exist.");
        if (row.pending?.delete === true) return ok(row);
        if (row.pending !== null)
          return invalid(
            "Withdraw the pending request before deleting this secret.",
          );
        if (row.encryptedValue === null) {
          tx.insert(retiredSecretKeyTable).values({ key }).run();
          tx.delete(secretTable).where(eq(secretTable.id, row.id)).run();
          return ok(null);
        }
        return ok(
          tx
            .update(secretTable)
            .set({
              pending: { ...proposal(row), delete: true },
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
      return row === null ? null : toDto(row);
    });
  }

  public proposeValue(
    input: SecretValueInput & { key: string; source: "generate" | "command" },
  ): Result<SecretDto, SecretValueError | InvalidSecret> {
    const problem = findSecretValueProblem(input.value);
    if (problem !== undefined)
      return err({ type: "INVALID_SECRET_VALUE", data: { problem } });
    if (input.source === "command")
      this.deps.secretRuntime.rememberForRedaction(input.value, input.key);
    return this.#change<InvalidSecret>(input, (row) => {
      if (row.pending !== null)
        return invalid("Withdraw the pending request first.");
      return ok({
        pending: { ...proposal(row), source: input.source },
        encryptedProposal: this.deps.secretCipher.encrypt(
          input.value,
          pendingIdentity(row),
        ),
      });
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
        ...(row.encryptedProposal !== null ? cleared : {}),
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
        ...cleared,
      }),
    );
  }

  public approve(
    input: SecretRevisionInput,
  ): Result<SecretDto | null, SecretReviewError> {
    const { secretCipher } = this.deps;
    return this.#mutate(
      input,
      (
        row,
      ): Result<Partial<SecretRow> | null, { type: "NO_PENDING_CHANGE" }> => {
        const { pending } = row;
        if (pending === null) return err({ type: "NO_PENDING_CHANGE" });
        if (pending.delete) return ok(null);
        const changes: Partial<SecretRow> = {
          ...declaration(pending),
          ...cleared,
        };
        if (row.encryptedProposal !== null) {
          const value = secretCipher.decrypt(
            row.encryptedProposal,
            pendingIdentity(row),
          );
          changes.encryptedValue = secretCipher.encrypt(value, identity(row));
          changes.valueSetAt = new Date();
        } else if (pending.key !== row.key && row.encryptedValue !== null) {
          const value = secretCipher.decrypt(row.encryptedValue, identity(row));
          changes.encryptedValue = secretCipher.encrypt(
            value,
            identity({ id: row.id, key: pending.key }),
          );
          changes.placeholder = newSecretPlaceholder();
        }
        return ok(changes);
      },
    );
  }

  public reject(
    input: SecretRevisionInput,
  ): Result<SecretDto, SecretReviewError> {
    return this.#change<{ type: "NO_PENDING_CHANGE" }>(input, (row) =>
      row.pending === null ? err({ type: "NO_PENDING_CHANGE" }) : ok(cleared),
    );
  }

  public publish(): void {
    const { secretCipher, secretRuntime } = this.deps;
    const rows = this.#rows();
    const pending = new Map<string, string>();
    for (const row of rows) {
      if (row.encryptedProposal !== null)
        pending.set(
          secretCipher.decrypt(row.encryptedProposal, pendingIdentity(row)),
          row.key,
        );
    }
    const secrets: ActiveSecret[] = rows.map((row) => ({
      key: row.key,
      mode: row.mode,
      hosts: row.hosts,
      placeholder: row.placeholder,
      value:
        row.encryptedValue === null
          ? undefined
          : secretCipher.decrypt(row.encryptedValue, identity(row)),
    }));
    secretRuntime.publish(secrets, "secrets", pending);
  }

  #rows(): SecretRow[] {
    return this.deps.database
      .select()
      .from(secretTable)
      .orderBy(asc(secretTable.key))
      .all();
  }

  #change<E>(
    input: SecretRevisionInput,
    plan: (row: SecretRow) => Result<Partial<SecretRow>, E>,
  ): Result<SecretDto, SecretRevisionError | E> {
    return this.#mutate(input, plan).map((row) => {
      if (row === null) throw new Error("Unexpected secret deletion");
      return row;
    });
  }

  #mutate<E>(
    input: SecretRevisionInput,
    plan: (row: SecretRow) => Result<Partial<SecretRow> | null, E>,
  ): Result<SecretDto | null, SecretRevisionError | E> {
    const result = this.deps.database.transaction(
      (tx): Result<SecretRow | null, SecretRevisionError | E> => {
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
        if (
          planned.value === null ||
          (planned.value.key !== undefined && planned.value.key !== row.key)
        )
          tx.insert(retiredSecretKeyTable).values({ key: row.key }).run();
        if (planned.value === null) {
          tx.delete(secretTable).where(eq(secretTable.id, row.id)).run();
          return ok(null);
        }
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
      return row === null ? null : toDto(row);
    });
  }
}

function pendingIdentity(row: SecretRow) {
  return `${identity(row)}\0proposal`;
}

function identity(row: Pick<SecretRow, "id" | "key">): string {
  return `${row.id}\0${row.key}`;
}

function validatePolicy(
  input: SecretDeclareInput,
): Result<{ mode: SecretMode; hosts: string[] }, SecretDeclareError> {
  if (!SECRET_KEY_PATTERN.test(input.key)) {
    return invalid(keyError);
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
        `${host} is not a supported host pattern. Use api.example.com or *.example.com, without a scheme, port, path or IP address.`,
      );
    }
    hosts.add(normalized);
  }
  return ok({ mode: "inject", hosts: [...hosts].sort() });
}

function declaration({ key, description, group, mode, hosts }: SecretProposal) {
  return { key, description, group, mode, hosts };
}

function sameDeclaration(a: SecretRow | SecretProposal, b: SecretProposal) {
  return (
    a.key === b.key &&
    a.description === b.description &&
    a.group === b.group &&
    a.mode === b.mode &&
    a.hosts.length === b.hosts.length &&
    a.hosts.every((host, i) => host === b.hosts[i])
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
    pending: row.pending,
  };
}
