import { randomBytes } from "node:crypto";

import type { Context } from "@earendil-works/chord/context";
import {
  defineExtension,
  defineTool,
  hook,
  ToolTask,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { createBashTool } from "@earendil-works/pi-durable/tools";
import { Type } from "typebox";

import {
  SECRET_GROUP_MAX_LENGTH,
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_KEY_PATTERN,
  SECRET_VALUE_MAX_BYTES,
  type SecretDto,
  secretModes,
  type SecretValueProblem,
} from "@/definitions/secret.defn";
import { type Redactor, redactResult } from "@/server/agent/redaction";
import { DOCS_VM_DIR } from "@/server/sandbox/vmPaths";
import {
  SECRET_HOST_MAX_LENGTH,
  SECRET_HOSTS_MAX,
} from "@/server/secrets/hosts";
import {
  secretErrorText,
  type SecretRuntime,
} from "@/server/secrets/SecretRuntime";
import {
  type SecretDeclareOutcome,
  type SecretService,
  SECRETS_MAX,
} from "@/server/services/SecretService";

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const BINDINGS_MAX = 20;
const GENERATED_VALUE_BYTES = 32;
const VALUE_COMMAND_TIMEOUT_SECONDS = 60;
const VALUE_COMMAND_MAX_LENGTH = 4000;

type SecretTools = {
  secret: Pick<
    SecretService,
    "declare" | "list" | "remove" | "reject" | "proposeValue"
  >;
  redactor: Pick<Redactor, "redact">;
};

export function createSecretsExtension(deps: SecretTools) {
  return defineExtension({
    name: "secrets",
    tools: [
      defineTool({
        name: "declare_secret",
        description: `Declare a secret, rename it or change how it is used. Returns its state, never its value. ${DOCS_VM_DIR}/features/secrets.md describes the modes, the host patterns and the approval of changes.`,
        parameters: Type.Object({
          description: Type.Optional(
            Type.String({
              maxLength: SECRET_DESCRIPTION_MAX_LENGTH,
              description:
                "Short description for the user, such as AnkiWeb password. Settings shows it as the title. Omit to keep the current description.",
            }),
          ),
          group: Type.Optional(
            Type.String({
              maxLength: SECRET_GROUP_MAX_LENGTH,
              description:
                "Name of the integration the secret belongs to, such as AnkiWeb. Omit to keep the current group.",
            }),
          ),
          key: Type.String({
            pattern: SECRET_KEY_PATTERN.source,
            description:
              "Stable key for commands, such as notion or anki-password. Letters, digits, dots, dashes and underscores.",
          }),
          newKey: Type.Optional(
            Type.String({
              pattern: SECRET_KEY_PATTERN.source,
              description:
                "To rename an existing secret, its new key. The old key then stops working and cannot be used again.",
            }),
          ),
          mode: Type.Union(
            secretModes.map((mode) => Type.Literal(mode)),
            {
              description:
                "inject: commands get a placeholder that the app replaces in requests to the hosts. reveal: commands get the value.",
            },
          ),
          hosts: Type.Optional(
            Type.Array(
              Type.String({ minLength: 1, maxLength: SECRET_HOST_MAX_LENGTH }),
              {
                maxItems: SECRET_HOSTS_MAX,
                description:
                  "For inject: HTTPS host names such as api.notion.com, or leading wildcard patterns such as *.example.com for subdomains only. Omit for reveal.",
              },
            ),
          ),
        }),
        replay: "unsafe",
        execute: (args) => {
          const result = deps.secret.declare({
            key: args.key,
            newKey: args.newKey,
            description: args.description,
            mode: args.mode,
            hosts: args.hosts ?? [],
            group: args.group,
          });
          if (result.isErr()) {
            return Promise.resolve(
              errorResult(
                result.error.type === "TOO_MANY_SECRETS"
                  ? `There are already ${String(SECRETS_MAX)} secrets, the most the app keeps. Tell the user that no more secrets can be declared.`
                  : result.error.data.message,
              ),
            );
          }
          const { secret, outcome } = result.value;
          return Promise.resolve(
            textResult(
              `${outcomeText(outcome, secret, args.key)}\n\n${describeSecret(secret)}`,
            ),
          );
        },
      }),
      defineTool({
        name: "list_secrets",
        description:
          "List the declared secrets with their mode, hosts, whether a value is set and pending changes. Never returns values.",
        parameters: Type.Object({}),
        replay: "safe",
        execute: () => {
          const secrets = deps.secret.list();
          return Promise.resolve(
            textResult(
              secrets.length === 0
                ? "No secrets are declared."
                : secrets.map(describeSecret).join("\n\n"),
            ),
          );
        },
      }),
      defineTool({
        name: "delete_secret",
        description:
          "Delete a secret. A secret without a value is deleted at once; a secret with a value is deleted when the user approves it in Settings. Its key cannot be used again.",
        parameters: Type.Object({
          key: Type.String({
            pattern: SECRET_KEY_PATTERN.source,
            description: "Key of the secret to delete.",
          }),
        }),
        replay: "unsafe",
        execute: (args) => {
          const result = deps.secret.remove(args.key);
          if (result.isErr()) {
            return Promise.resolve(errorResult(result.error.data.message));
          }
          const secret = result.value;
          return Promise.resolve(
            textResult(
              secret === null
                ? `Deleted ${args.key}. ${retiredKeyText(args.key)}`
                : `${args.key} has a value, so its deletion waits until the user approves it in Settings. The secret stays in use until then.\n\n${describeSecret(secret)}`,
            ),
          );
        },
      }),
      defineTool({
        name: "withdraw_secret_change",
        description:
          "Withdraw the pending change, deletion or value of a secret that waits for the user's approval.",
        parameters: Type.Object({
          key: Type.String({
            pattern: SECRET_KEY_PATTERN.source,
            description: "Key of the secret.",
          }),
        }),
        replay: "unsafe",
        execute: (args) => {
          const current = findSecret(deps.secret, args.key);
          if (current === undefined) {
            return Promise.resolve(errorResult(notFoundText(args.key)));
          }
          const result = deps.secret.reject({
            id: current.id,
            revision: current.revision,
          });
          if (result.isErr()) {
            return Promise.resolve(
              errorResult(
                result.error.type === "NO_PENDING_CHANGE"
                  ? `${args.key} has no pending change.`
                  : changedText(args.key),
              ),
            );
          }
          return Promise.resolve(
            textResult(
              `Withdrew the pending change of ${args.key}.\n\n${describeSecret(result.value)}`,
            ),
          );
        },
      }),
      defineTool({
        name: "set_secret_value",
        description: `Propose a value for a declared secret without seeing it: the app generates a random value, or takes the standard output of a command in your machine. Neither the value nor the command's output or errors reach you. The value takes effect when the user approves it in Settings. The command runs once, for at most ${String(VALUE_COMMAND_TIMEOUT_SECONDS)} seconds, and is not rerun after a restart.`,
        parameters: Type.Object({
          key: Type.String({
            pattern: SECRET_KEY_PATTERN.source,
            description: "Key of the secret.",
          }),
          command: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: VALUE_COMMAND_MAX_LENGTH,
              description:
                "Bash command whose standard output, without trailing line breaks, becomes the value, such as a CLI that creates a token. Omit to generate a random value.",
            }),
          ),
        }),
        replay: "unsafe",
        execute: async (args, api, context) => {
          const current = findSecret(deps.secret, args.key);
          if (current === undefined) return errorResult(notFoundText(args.key));
          if (current.pending !== null) {
            return errorResult(
              `${args.key} already has a pending change. Withdraw it with withdraw_secret_change first. ${args.command === undefined ? "" : "The command did not run."}`.trim(),
            );
          }
          let value: string;
          if (args.command === undefined) {
            value = randomBytes(GENERATED_VALUE_BYTES).toString("base64url");
          } else {
            if (api.env === undefined) {
              return errorResult(
                "Your machine is not available. The command did not run.",
              );
            }
            const captured = await captureStdout(
              api.env,
              args.command,
              context,
            );
            if (!captured.ok) return errorResult(captured.message);
            value = captured.value;
          }
          const result = deps.secret.proposeValue({
            id: current.id,
            key: current.key,
            revision: current.revision,
            value,
            source: args.command === undefined ? "generate" : "command",
          });
          if (result.isErr()) {
            const error = result.error;
            switch (error.type) {
              case "INVALID_SECRET_VALUE":
                return errorResult(valueProblemText(error.data.problem));
              case "INVALID_SECRET":
                return errorResult(error.data.message);
              case "SECRET_NOT_FOUND":
              case "SECRET_CHANGED":
                return errorResult(
                  `${args.key} changed or was removed. No value was proposed. Check list_secrets.${args.command === undefined ? "" : " The command ran and may have changed the provider. Check there before retrying."}`,
                );
            }
          }
          return textResult(
            `Proposed a ${args.command === undefined ? "generated" : "command"} value for ${args.key}. Ask the user to approve it in Settings; until then the current value stays in effect.\n\n${describeSecret(result.value)}`,
          );
        },
      }),
    ],
    hooks: [
      hook(ToolTask, {
        afterTool: (_call, result) => redactResult(deps.redactor, result),
      }),
    ],
  });
}

export function createSecretBashTool(
  runtime: Pick<SecretRuntime, "prepare">,
): ToolRegistration {
  const base: Omit<
    ReturnType<typeof createBashTool>,
    "prepareArguments" | "cancel"
  > = createBashTool();
  const shell = base.parameters as {
    properties: Record<string, object>;
    required?: string[];
  };
  const command = shell.properties["command"];
  const timeout = shell.properties["timeout"];
  if (command === undefined || timeout === undefined) {
    throw new Error("The bash tool has no command or timeout parameter.");
  }
  const required = new Set(shell.required ?? []);
  const shellProperties = Object.fromEntries(
    Object.entries(shell.properties).map(([key, schema]) => [
      key,
      required.has(key)
        ? Type.Unsafe<unknown>(schema)
        : Type.Optional(Type.Unsafe<unknown>(schema)),
    ]),
  );
  return defineTool({
    ...base,
    description: `${base.description} To give the command secrets, map environment variable names to secret keys in secrets.`,
    parameters: Type.Object({
      ...shellProperties,
      command: Type.Unsafe<string>(command),
      timeout: Type.Optional(Type.Unsafe<number>(timeout)),
      secrets: Type.Optional(
        Type.Record(
          Type.String(),
          Type.Union([
            Type.String(),
            Type.Object(
              { oauth: Type.String(), mode: Type.Literal("reveal") },
              { additionalProperties: false },
            ),
          ]),
          {
            maxProperties: BINDINGS_MAX,
            description:
              'Environment variables from secret keys, connection:<reference> such as connection:notion/1, or OAuth account refs. Strings use the approved secret mode or OAuth inject. For approved OAuth reveal use {"VARIABLE":{"oauth":"oauth:mail/1","mode":"reveal"}}.',
          },
        ),
      ),
    }),
    execute: async (args, api, context) => {
      const { secrets, ...bash } = args;
      if (secrets === undefined || Object.keys(secrets).length === 0) {
        return base.execute(bash, api, context);
      }
      const invalid = Object.keys(secrets).find(
        (variable) => !ENV_NAME.test(variable),
      );
      if (invalid !== undefined) {
        return errorResult(
          `${invalid} is not a valid environment variable name. The command did not run.`,
        );
      }
      const resolved = await runtime.prepare(secrets);
      if (resolved.isErr()) {
        return errorResult(
          `${secretErrorText(resolved.error)} The command did not run.`,
        );
      }
      const env = resolved.value;
      return createBashTool({
        prepare: (execution) => {
          Object.assign(execution.env, env);
        },
      }).execute(bash, api, context);
    },
  });
}

function textResult(text: string): ToolExecutionResult {
  return { output: [{ type: "text", text }] };
}

function errorResult(text: string): ToolExecutionResult {
  return { isError: true, output: [{ type: "text", text }] };
}

type Captured = { ok: true; value: string } | { ok: false; message: string };

async function captureStdout(
  env: ExecutionEnv,
  command: string,
  context: Context,
): Promise<Captured> {
  const limit = SECRET_VALUE_MAX_BYTES + 2;
  const encoder = new TextEncoder();
  let stdout = "";
  let bytes = 0;
  let tooLong = false;
  let result: Awaited<ReturnType<ExecutionEnv["exec"]>>;
  try {
    result = await env.exec(
      command,
      {
        timeout: VALUE_COMMAND_TIMEOUT_SECONDS,
        onOutput: (text, _context, info) => {
          if (tooLong) return;
          bytes += encoder.encode(text).byteLength;
          if (bytes > limit) {
            tooLong = true;
            stdout = "";
            throw new Error("Output limit reached");
          }
          if (info.stream === "stdout") stdout += text;
        },
      },
      context,
    );
  } catch {
    return { ok: false, message: "The command could not run in your machine." };
  }
  if (tooLong) {
    return {
      ok: false,
      message: `The command printed more than ${String(SECRET_VALUE_MAX_BYTES / 1024)} KB, so it was stopped. No value was proposed.`,
    };
  }
  if (!result.ok) {
    stdout = "";
    switch (result.error.code) {
      case "timeout":
        return {
          ok: false,
          message: `The command did not finish within ${String(VALUE_COMMAND_TIMEOUT_SECONDS)} seconds. No value was proposed.`,
        };
      case "aborted":
        return {
          ok: false,
          message: "The command was stopped. No value was proposed.",
        };
      default:
        return {
          ok: false,
          message: "The command could not run in your machine.",
        };
    }
  }
  if (result.value.exitCode !== 0) {
    return {
      ok: false,
      message: `The command exited with code ${String(result.value.exitCode)}. Its output is not shown. No value was proposed.`,
    };
  }
  return { ok: true, value: stdout.replace(/[\r\n]+$/, "") };
}

function findSecret(
  secret: Pick<SecretService, "list">,
  key: string,
): SecretDto | undefined {
  return secret.list().find((entry) => entry.key === key);
}

function notFoundText(key: string): string {
  return `No secret has the key ${key}. Use list_secrets to see the declared secrets.`;
}

function changedText(key: string): string {
  return `${key} changed meanwhile. Check it with list_secrets and try again.`;
}

function retiredKeyText(key: string): string {
  return `The key ${key} no longer works and cannot be used again. Update the skills, notes, files and scripts you have permission to change.`;
}

function valueProblemText(problem: SecretValueProblem): string {
  const reason = {
    empty: "The command printed nothing.",
    short: "The value is too short.",
    long: "The value is too long.",
    nul: "The value contains a NUL character.",
    placeholder: "The value contains a secret placeholder.",
  }[problem];
  return `${reason} No value was proposed.`;
}

function outcomeText(
  outcome: SecretDeclareOutcome,
  secret: SecretDto,
  key: string,
): string {
  switch (outcome) {
    case "created":
      return `Declared ${secret.key}. Ask the user to enter the value in Settings, or propose a new value with set_secret_value.`;
    case "updated":
      return secret.key === key
        ? `Updated ${secret.key}.`
        : `Renamed ${key} to ${secret.key}. ${retiredKeyText(key)}`;
    case "unchanged":
      return `${secret.key} is already declared this way.`;
    case "proposed":
      return `${secret.key} has a value, so the change waits until the user approves it in Settings. The current use stays in effect until then.${
        secret.pending !== null && secret.pending.key !== secret.key
          ? ` Once it is approved, the key ${secret.key} no longer works and cannot be used again: then update references where you have permission.`
          : ""
      }`;
    case "updated-and-withdrawn":
      return `Updated ${secret.key} and withdrew its pending declaration change.`;
    case "proposal-cancelled":
      return `Withdrew the pending change of ${secret.key}.`;
  }
}

function describeSecret(secret: SecretDto): string {
  const lines = [
    `Key: ${secret.key}`,
    ...(secret.description === ""
      ? []
      : [`Description: ${secret.description}`]),
    ...(secret.group === "" ? [] : [`Group: ${secret.group}`]),
    `Mode: ${secret.mode}`,
    ...(secret.mode === "inject" ? [`Hosts: ${secret.hosts.join(", ")}`] : []),
    `Value: ${secret.valueSetAt === null ? "not set" : `set ${secret.valueSetAt.toISOString()}`}`,
  ];
  if (secret.pending !== null) {
    lines.push(`Pending, waiting for approval: ${pendingText(secret)}`);
  }
  return lines.join("\n");
}

function pendingText(secret: SecretDto): string {
  const pending = secret.pending;
  if (pending === null) return "";
  if (pending.delete) return "deletion";
  if (pending.source !== null) {
    return pending.source === "generate"
      ? "a generated value"
      : "a value from a command";
  }
  const changes = [
    ...(pending.key === secret.key ? [] : [`key ${pending.key}`]),
    ...(pending.description === secret.description
      ? []
      : [`description ${pending.description}`]),
    ...(pending.group === secret.group ? [] : [`group ${pending.group}`]),
    `mode ${pending.mode}`,
    ...(pending.mode === "inject" ? [`hosts ${pending.hosts.join(", ")}`] : []),
  ];
  return changes.join(", ");
}
