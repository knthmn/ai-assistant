import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { SECRET_PLACEHOLDER_PREFIX } from "@/definitions/secret.defn";
import { secretTable } from "@/server/database/secret.schema";
import {
  createSecretCipher,
  SecretDecryptionError,
} from "@/server/secrets/encryption";
import { SECRETS_MAX, SecretService } from "@/server/services/SecretService";
import { useTestDependencies } from "@/server/testUtils";

describe("SecretService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function declare(name: string, mode: "inject" | "reveal", hosts: string[]) {
    const result = getContainer().cradle.secret.declare({
      key: name,
      mode,
      hosts,
    });
    if (result.isErr()) throw new Error(JSON.stringify(result.error));
    return result.value;
  }

  function setValue(name: string, value: string) {
    const { secret } = getContainer().cradle;
    const current = secret.list().find((entry) => entry.key === name);
    if (current === undefined) throw new Error(`no secret ${name}`);
    const result = secret.setValue({
      id: current.id,
      revision: current.revision,
      value,
    });
    if (result.isErr()) throw new Error(JSON.stringify(result.error));
    return result.value;
  }

  function runtimeSecret(name: string) {
    return getContainer()
      .cradle.secretRuntime.list()
      .find((entry) => entry.key === name);
  }

  it("declares a secret with normalized hosts and no value", () => {
    const { secret, outcome } = declare("notion", "inject", [
      "API.Notion.com",
      "api.notion.com",
      "bücher.example",
    ]);

    expect(outcome).toBe("created");
    expect(secret).toMatchObject({
      key: "notion",
      mode: "inject",
      hosts: ["api.notion.com", "xn--bcher-kva.example"],
      valueSet: false,
      valueSetAt: null,
      pending: null,
      revision: 1,
    });
    expect(runtimeSecret("notion")).toMatchObject({ value: undefined });
    expect(runtimeSecret("notion")?.placeholder).toMatch(
      new RegExp(`^${SECRET_PLACEHOLDER_PREFIX}[0-9a-f]{32}$`),
    );
  });

  it.each([
    ["a bad name", "-notion", "inject", ["api.notion.com"]],
    ["inject without hosts", "a", "inject", []],
    ["reveal with hosts", "a", "reveal", ["api.notion.com"]],
    ["a public suffix wildcard", "a", "inject", ["*.co.uk"]],
    ["a partial label wildcard", "a", "inject", ["api*.notion.com"]],
    ["a URL", "a", "inject", ["https://api.notion.com"]],
    ["a port", "a", "inject", ["api.notion.com:443"]],
    ["a path", "a", "inject", ["api.notion.com/v1"]],
    ["an IP address", "a", "inject", ["127.0.0.1"]],
    ["a single label", "a", "inject", ["localhost"]],
    ["a trailing dot", "a", "inject", ["api.notion.com."]],
  ] as const)("rejects %s", (_, name, mode, hosts) => {
    const result = getContainer().cradle.secret.declare({
      key: name,
      mode,
      hosts: [...hosts],
    });

    expect(result._unsafeUnwrapErr().type).toBe("INVALID_SECRET");
    expect(getContainer().cradle.secret.list()).toEqual([]);
  });

  it("groups secrets without asking for approval", () => {
    const { secret } = declare("anki-user", "reveal", []);
    expect(secret.group).toBe("");
    setValue("anki-user", "user-name-value");

    const grouped = getContainer().cradle.secret.declare({
      key: "anki-user",
      mode: "reveal",
      hosts: [],
      group: "  AnkiWeb ",
    });
    expect(grouped._unsafeUnwrap()).toMatchObject({
      outcome: "updated",
      secret: { group: "AnkiWeb", pending: null, valueSet: true },
    });

    const kept = declare("anki-user", "reveal", []);
    expect(kept.outcome).toBe("unchanged");
    expect(kept.secret.group).toBe("AnkiWeb");

    const tooLong = getContainer().cradle.secret.declare({
      key: "anki-user",
      mode: "reveal",
      hosts: [],
      group: "x".repeat(65),
    });
    expect(tooLong._unsafeUnwrapErr().type).toBe("INVALID_SECRET");
  });

  it("keeps and updates a description without asking for approval", () => {
    declare("anki-password", "reveal", []);
    setValue("anki-password", "password-value");
    const { secret } = getContainer().cradle;

    const described = secret.declare({
      key: "anki-password",
      mode: "reveal",
      hosts: [],
      description: " AnkiWeb password ",
    });
    expect(described._unsafeUnwrap()).toMatchObject({
      outcome: "updated",
      secret: { description: "AnkiWeb password", pending: null },
    });
    expect(declare("anki-password", "reveal", []).secret.description).toBe(
      "AnkiWeb password",
    );
    expect(
      secret
        .declare({
          key: "anki-password",
          mode: "reveal",
          hosts: [],
          description: "x".repeat(201),
        })
        ._unsafeUnwrapErr().type,
    ).toBe("INVALID_SECRET");
  });

  it("limits the number of secrets", () => {
    for (let index = 0; index < SECRETS_MAX; index++) {
      declare(`s${String(index)}`, "reveal", []);
    }

    const result = getContainer().cradle.secret.declare({
      key: "one-more",
      mode: "reveal",
      hosts: [],
    });

    expect(result._unsafeUnwrapErr()).toEqual({ type: "TOO_MANY_SECRETS" });
  });

  it("treats the same declaration as unchanged", () => {
    declare("a", "inject", ["api.example.com"]);

    const again = declare("a", "inject", ["API.example.com"]);

    expect(again.outcome).toBe("unchanged");
    expect(again.secret.revision).toBe(1);
  });

  it("keeps populated wildcard host changes pending until approval", () => {
    declare("a", "inject", ["api.example.com"]);
    setValue("a", "token-value");

    const proposed = declare("a", "inject", ["*.EXAMPLE.com"]);
    expect(proposed.outcome).toBe("proposed");
    expect(proposed.secret).toMatchObject({
      hosts: ["api.example.com"],
      pending: { mode: "inject", hosts: ["*.example.com"] },
    });
    expect(runtimeSecret("a")?.hosts).toEqual(["api.example.com"]);

    const approved = getContainer().cradle.secret.approve({
      id: proposed.secret.id,
      revision: proposed.secret.revision,
    });
    expect(approved._unsafeUnwrap()).toMatchObject({
      hosts: ["*.example.com"],
      pending: null,
    });
    expect(runtimeSecret("a")?.hosts).toEqual(["*.example.com"]);
  });

  it("changes the policy of a secret without a value at once", () => {
    declare("a", "inject", ["api.example.com"]);

    const changed = declare("a", "reveal", []);

    expect(changed.outcome).toBe("updated");
    expect(changed.secret).toMatchObject({ mode: "reveal", hosts: [] });
    expect(runtimeSecret("a")?.mode).toBe("reveal");
  });

  it("stores a value encrypted and publishes it", () => {
    declare("a", "reveal", []);

    const updated = setValue("a", "  the value  ");

    expect(updated.valueSet).toBe(true);
    expect(updated.valueSetAt).toBeInstanceOf(Date);
    expect(runtimeSecret("a")?.value).toBe("  the value  ");
    const row = getContainer().cradle.database.select().from(secretTable).get();
    expect(row?.encryptedValue).toMatch(/^v1\./);
    expect(JSON.stringify(row)).not.toContain("the value");

    const raw = new DatabaseSync(getContainer().cradle.paths.appDatabaseFile, {
      readOnly: true,
    });
    try {
      expect(
        JSON.stringify(raw.prepare("select * from secret").all()),
      ).not.toContain("the value");
    } finally {
      raw.close();
    }
  });

  it("keeps a pending change when the value is replaced", () => {
    declare("a", "inject", ["api.example.com"]);
    setValue("a", "token-value");
    declare("a", "reveal", []);

    const replaced = setValue("a", "other-token-value");

    expect(replaced).toMatchObject({
      mode: "inject",
      hosts: ["api.example.com"],
      pending: { mode: "reveal", hosts: [] },
    });
    expect(runtimeSecret("a")).toMatchObject({
      mode: "inject",
      value: "other-token-value",
    });
  });

  it("refuses to load values with another key and keeps them", () => {
    declare("a", "reveal", []);
    setValue("a", "token-value");
    const { database } = getContainer().cradle;
    const before = database.select().from(secretTable).get()?.encryptedValue;
    const other = new SecretService({
      ...getContainer().cradle,
      secretCipher: createSecretCipher(Buffer.alloc(32, 9)),
    });

    expect(() => {
      other.publish();
    }).toThrow(SecretDecryptionError);
    expect(database.select().from(secretTable).get()?.encryptedValue).toBe(
      before,
    );
  });

  it.each([
    ["too short", "short"],
    ["a NUL character", "with\0nul-char"],
    ["a placeholder", `x${SECRET_PLACEHOLDER_PREFIX}y-value`],
  ])("rejects a value with %s", (_, value) => {
    const { secret } = declare("a", "reveal", []);

    const result = getContainer().cradle.secret.setValue({
      id: secret.id,
      revision: secret.revision,
      value,
    });

    expect(result._unsafeUnwrapErr()).toMatchObject({
      type: "INVALID_SECRET_VALUE",
    });
  });

  it("rejects a value with a placeholder prefix", () => {
    const { secret } = declare("a", "reveal", []);

    const result = getContainer().cradle.secret.setValue({
      id: secret.id,
      revision: secret.revision,
      value: `x${SECRET_PLACEHOLDER_PREFIX}y`,
    });

    expect(result._unsafeUnwrapErr()).toMatchObject({
      type: "INVALID_SECRET_VALUE",
    });
  });

  it("keeps the active policy of a secret with a value until approval", () => {
    declare("a", "inject", ["api.example.com"]);
    setValue("a", "token-value");

    const proposed = declare("a", "reveal", []);

    expect(proposed.outcome).toBe("proposed");
    expect(proposed.secret).toMatchObject({
      mode: "inject",
      hosts: ["api.example.com"],
      pending: { mode: "reveal", hosts: [] },
    });
    expect(runtimeSecret("a")?.mode).toBe("inject");
    expect(declare("a", "reveal", []).secret.revision).toBe(
      proposed.secret.revision,
    );

    const approved = getContainer().cradle.secret.approve({
      id: proposed.secret.id,
      revision: proposed.secret.revision,
    });

    expect(approved._unsafeUnwrap()).toMatchObject({
      mode: "reveal",
      hosts: [],
      pending: null,
      valueSet: true,
    });
    expect(runtimeSecret("a")).toMatchObject({
      mode: "reveal",
      value: "token-value",
    });
  });

  it("reserves proposed keys, and renames the encrypted value only on approval", async () => {
    const { secret, secretRuntime } = getContainer().cradle;
    declare("atlas", "inject", ["api.example.com"]);
    setValue("atlas", "sample-value");
    const original = runtimeSecret("atlas");
    const proposal = secret
      .declare({
        key: "atlas",
        newKey: "atlas-next",
        mode: "inject",
        hosts: ["files.example.com"],
        description: "Files",
        group: "Storage",
      })
      ._unsafeUnwrap().secret;
    expect(proposal).toMatchObject({
      key: "atlas",
      description: "",
      group: "",
      pending: { key: "atlas-next", description: "Files", group: "Storage" },
    });
    expect(runtimeSecret("atlas")).toEqual(original);
    expect(
      secret.declare({ key: "atlas-next", mode: "reveal", hosts: [] }).isErr(),
    ).toBe(true);
    secret.approve(proposal)._unsafeUnwrap();
    expect(runtimeSecret("atlas-next")).toMatchObject({
      value: "sample-value",
      hosts: ["files.example.com"],
    });
    expect(runtimeSecret("atlas-next")?.placeholder).not.toBe(
      original?.placeholder,
    );
    expect(await secretRuntime.prepare({ TOKEN: "atlas" })).toMatchObject({
      error: { type: "SECRET_UNKNOWN" },
    });
    expect(
      secret.declare({ key: "atlas", mode: "reveal", hosts: [] }).isErr(),
    ).toBe(true);
  });

  it("reports withdrawal when an immediate edit supersedes a pending rename", () => {
    const { secret } = getContainer().cradle;
    declare("sample", "reveal", []);
    setValue("sample", "sample-value");
    const policy = { key: "sample", mode: "reveal" as const, hosts: [] };
    const rename = secret
      .declare({ ...policy, newKey: "renamed" })
      ._unsafeUnwrap();
    expect(
      secret.declare({ ...policy, description: "New name" })._unsafeUnwrap(),
    ).toMatchObject({
      outcome: "updated-and-withdrawn",
      secret: { key: "sample", description: "New name", pending: null },
    });
    expect(secret.approve(rename.secret).isErr()).toBe(true);
  });

  it("rejects collisions and retires empty names immediately", () => {
    const { secret } = getContainer().cradle;
    declare("first", "reveal", []);
    declare("second", "reveal", []);
    const rename = (newKey: string) =>
      secret.declare({ key: "first", newKey, mode: "reveal", hosts: [] });
    expect(rename("second").isErr()).toBe(true);
    expect(rename("bad key").isErr()).toBe(true);
    expect(rename("third")._unsafeUnwrap().secret.key).toBe("third");
    expect(rename("fourth").isErr()).toBe(true);
    expect(secret.remove("third")._unsafeUnwrap()).toBeNull();
    for (const key of ["first", "third"])
      expect(secret.declare({ key, mode: "reveal", hosts: [] }).isErr()).toBe(
        true,
      );
  });

  it("deletes a populated secret only on approval, freeing a slot but not its key", () => {
    const { secret } = getContainer().cradle;
    declare("token", "reveal", []);
    setValue("token", "test-value");
    for (let index = 1; index < SECRETS_MAX; index++)
      declare(`other-${String(index)}`, "reveal", []);
    const before = secret.list().find((row) => row.key === "token");
    if (!before) throw new Error("Missing token");
    const pending = secret.remove("token")._unsafeUnwrap();
    if (!pending) throw new Error("Expected pending deletion");
    expect(pending.pending?.delete).toBe(true);
    expect(runtimeSecret("token")?.value).toBe("test-value");
    expect(secret.approve(before).isErr()).toBe(true);
    secret.reject(pending)._unsafeUnwrap();
    expect(secret.approve(pending).isErr()).toBe(true);
    const again = secret.remove("token")._unsafeUnwrap();
    if (!again) throw new Error("Expected pending deletion");
    expect(secret.approve(again)._unsafeUnwrap()).toBeNull();
    expect(runtimeSecret("token")).toBeUndefined();
    expect(
      secret.declare({ key: "token", mode: "reveal", hosts: [] }).isErr(),
    ).toBe(true);
    expect(declare("another", "reveal", []).outcome).toBe("created");
  });

  it("covers nested wildcards but not their parent or a sibling suffix", () => {
    declare("a", "inject", ["*.example.com"]);
    setValue("a", "sample-value");
    for (const host of ["example.com", "fakeexample.com", "*.fakeexample.com"])
      expect(declare("a", "inject", [host]).outcome).toBe("proposed");
    expect(
      declare("a", "inject", ["*.sub.example.com", "api.example.com"]).outcome,
    ).toBe("updated-and-withdrawn");
    expect(
      declare("a", "inject", ["api.example.com"]).secret.pending,
    ).toBeNull();
    expect(declare("a", "inject", ["*.example.com"]).outcome).toBe("proposed");
  });

  it("isolates proposals from active values and redacts before approval", () => {
    const { secret, secretRuntime, database } = getContainer().cradle;
    const first = declare("api", "reveal", []).secret;
    const value = "sample-proposed-token";
    const pending = secret
      .proposeValue({ ...first, value, source: "command" })
      ._unsafeUnwrap();
    expect(runtimeSecret("api")?.value).toBeUndefined();
    expect(secretRuntime.redactions().has(value)).toBe(true);
    expect(
      JSON.stringify(database.select().from(secretTable).get()),
    ).not.toContain(value);
    expect(JSON.stringify(secret.list())).not.toContain(value);
    expect(pending.pending?.source).toBe("command");
    const active = secret.approve(pending)._unsafeUnwrap();
    expect(
      secret.proposeValue({ ...first, value, source: "command" }),
    ).toMatchObject({
      error: { type: "SECRET_CHANGED" },
    });
    if (!active) throw new Error("Missing token");
    const replacement = secret
      .proposeValue({ ...active, value: "another-value", source: "generate" })
      ._unsafeUnwrap();
    expect(runtimeSecret("api")?.value).toBe(value);
    secret.reject(replacement)._unsafeUnwrap();
    expect(secret.approve(replacement).isErr()).toBe(true);
    expect(
      database.select().from(secretTable).get()?.encryptedProposal,
    ).toBeNull();
    expect(runtimeSecret("api")?.value).toBe(value);
  });

  it("invalidates the agent proposal on manual entry even if an approval dialog remains open", () => {
    const { secret, database } = getContainer().cradle;
    const first = declare("api", "reveal", []).secret;
    const pending = secret
      .proposeValue({
        ...first,
        value: "example-command-output",
        source: "command",
      })
      ._unsafeUnwrap();
    const manual = secret
      .setValue({ ...pending, value: "example-manual-input" })
      ._unsafeUnwrap();
    expect(manual.pending).toBeNull();
    expect(secret.approve(pending)).toMatchObject({
      error: { type: "SECRET_CHANGED" },
    });
    expect(runtimeSecret("api")?.value).toBe("example-manual-input");
    expect(
      database.select().from(secretTable).get()?.encryptedProposal,
    ).toBeNull();
  });

  it("rejects a proposal and cancels it on redeclaring the active policy", () => {
    declare("a", "inject", ["api.example.com"]);
    setValue("a", "token-value");
    const proposed = declare("a", "inject", ["evil.example.com"]);

    const cancelled = declare("a", "inject", ["api.example.com"]);
    expect(cancelled.outcome).toBe("proposal-cancelled");
    expect(cancelled.secret.pending).toBeNull();

    const again = declare("a", "inject", ["other.example.com"]);
    const rejected = getContainer().cradle.secret.reject({
      id: again.secret.id,
      revision: again.secret.revision,
    });
    expect(rejected._unsafeUnwrap()).toMatchObject({
      hosts: ["api.example.com"],
      pending: null,
    });
    expect(
      getContainer()
        .cradle.secret.reject({
          id: proposed.secret.id,
          revision: rejected._unsafeUnwrap().revision,
        })
        ._unsafeUnwrapErr(),
    ).toEqual({ type: "NO_PENDING_CHANGE" });
  });

  it("refuses to approve a proposal that changed after it was shown", () => {
    declare("a", "inject", ["api.example.com"]);
    setValue("a", "token-value");
    const shown = declare("a", "inject", ["one.example.com"]);
    declare("a", "inject", ["two.example.com"]);

    const result = getContainer().cradle.secret.approve({
      id: shown.secret.id,
      revision: shown.secret.revision,
    });

    expect(result._unsafeUnwrapErr()).toEqual({ type: "SECRET_CHANGED" });
    expect(runtimeSecret("a")?.hosts).toEqual(["api.example.com"]);
  });

  it("deletes a value, keeps the declaration and clears a proposal", () => {
    declare("a", "inject", ["api.example.com"]);
    setValue("a", "token-value");
    const proposed = declare("a", "reveal", []);

    const deleted = getContainer().cradle.secret.deleteValue({
      id: proposed.secret.id,
      revision: proposed.secret.revision,
    });

    expect(deleted._unsafeUnwrap()).toMatchObject({
      key: "a",
      mode: "inject",
      valueSet: false,
      valueSetAt: null,
      pending: null,
    });
    expect(runtimeSecret("a")?.value).toBeUndefined();
  });

  it("keeps replaced and deleted values for redaction", () => {
    const { secret } = declare("a", "reveal", []);
    setValue("a", "first-value");
    setValue("a", "second-value");
    const current = getContainer().cradle.secret.list()[0];
    if (current === undefined) throw new Error("no secret");
    getContainer().cradle.secret.deleteValue({
      id: secret.id,
      revision: current.revision,
    });

    expect([
      ...getContainer().cradle.secretRuntime.redactions().keys(),
    ]).toEqual(expect.arrayContaining(["first-value", "second-value"]));
  });

  it("reports a missing secret and a stale revision", () => {
    const { secret } = declare("a", "reveal", []);

    expect(
      getContainer()
        .cradle.secret.deleteValue({ id: "missing", revision: 1 })
        ._unsafeUnwrapErr(),
    ).toEqual({ type: "SECRET_NOT_FOUND" });
    expect(
      getContainer()
        .cradle.secret.setValue({
          id: secret.id,
          revision: secret.revision + 1,
          value: "valid-value",
        })
        ._unsafeUnwrapErr(),
    ).toEqual({ type: "SECRET_CHANGED" });
  });
});
