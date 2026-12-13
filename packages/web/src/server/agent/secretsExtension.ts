import {
  defineExtension,
  defineTool,
  hook,
  ToolTask,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { createBashTool } from "@earendil-works/pi-durable/tools";
import { Type } from "typebox";

import {
  SECRET_GROUP_MAX_LENGTH,
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_KEY_PATTERN,
  type SecretDto,
  secretModes,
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

type SecretTools = {
  secret: Pick<SecretService, "declare" | "list">;
  redactor: Pick<Redactor, "redact">;
};

export function createSecretsExtension(deps: SecretTools) {
  return defineExtension({
    name: "secrets",
    tools: [
      defineTool({
        name: "declare_secret",
        description: `Declare a secret that the user enters in Settings, or change how an existing secret is used. Returns its state, never its value. ${DOCS_VM_DIR}/features/secrets.md describes the modes, the host patterns and the approval of changes.`,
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
                "Name of the integration the secret belongs to, such as AnkiWeb. Settings shows secrets of one group together. Omit to keep the current group.",
            }),
          ),
          key: Type.String({
            pattern: SECRET_KEY_PATTERN.source,
            description:
              "Stable key for commands, such as notion or anki-password. Letters, digits, dots, dashes and underscores.",
          }),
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
        replay: "safe",
        execute: (args) => {
          const result = deps.secret.declare({
            key: args.key,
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
              `${outcomeText(outcome, secret)}\n\n${describeSecret(secret)}`,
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
              'Environment variables from secret keys or OAuth account refs. Strings use the approved secret mode or OAuth inject. For approved OAuth reveal use {"VARIABLE":{"oauth":"oauth:mail/1","mode":"reveal"}}.',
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

function outcomeText(outcome: SecretDeclareOutcome, secret: SecretDto): string {
  switch (outcome) {
    case "created":
      return `Declared ${secret.key}. Ask the user to enter its value in Settings.`;
    case "updated":
      return `Updated ${secret.key}.`;
    case "unchanged":
      return `${secret.key} is already declared this way.`;
    case "proposed":
      return `${secret.key} has a value, so the change waits until the user approves it in Settings. The current use stays in effect until then.`;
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
    lines.push(
      `Pending change, waiting for approval: mode ${secret.pending.mode}${
        secret.pending.mode === "inject"
          ? `, hosts ${secret.pending.hosts.join(", ")}`
          : ""
      }`,
    );
  }
  return lines.join("\n");
}
