import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  hook,
  section,
  ToolTask,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { createBashTool } from "@earendil-works/pi-durable/tools";

import {
  SECRET_GROUP_MAX_LENGTH,
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_KEY_PATTERN,
  type SecretDto,
  secretModes,
} from "@/definitions/secret.defn";
import { type Redactor, redactResult } from "@/server/agent/redaction";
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

const PROMPT = [
  "Secrets hold API keys, tokens and passwords. Never ask the user to send a secret in the chat. Declare it with declare_secret, ask the user to enter its value in Settings, and wait until they tell you it is done.",
  "Give each secret a short description that the user understands, such as AnkiWeb password. Give the secrets of one integration the same group, such as AnkiWeb.",
  'Give a command secrets through the secrets parameter of bash. It maps environment variable names to secret keys, for example {"NOTION_API_TOKEN": "notion"}. Never put a secret value in a command.',
  "Prefer inject. With inject, the command gets a placeholder, and the app puts the real value into HTTP headers and query parameters of HTTPS requests to the declared hosts only. A leading *. includes subdomains at any depth, but not the domain itself. Subdomains can be controlled by unrelated users. Host restrictions do not authorize API access or guarantee who owns content there. Requests that send the placeholder anywhere else are blocked.",
  "Use reveal only for request bodies, protocols other than HTTP, and login flows. With reveal, the command gets the real value.",
  "Give a CLI its token through an environment variable instead of running its login command.",
  "The app replaces exact secret values in tool output with [secret KEY]. It cannot hide a changed or encoded value, so do not print, encode or store secret values.",
  "If a secret value may have leaked, for example in a changed form in output or in a request to an unexpected host, tell the user with add_message which secret leaked and how. Never repeat the value. Remind the user to treat the secret as leaked. Do not revoke or rotate it yourself.",
  "A new or deleted value applies to the next command. To change the mode or hosts of a secret that has a value, declare it again: the change applies after the user approves it in Settings.",
].join("\n");

type SecretTools = {
  secret: Pick<SecretService, "declare" | "list">;
  redactor: Pick<Redactor, "redact">;
};

export function createSecretsExtension(deps: SecretTools) {
  return defineExtension({
    name: "secrets",
    sections: [section("secrets", () => PROMPT)],
    tools: [
      defineTool({
        name: "declare_secret",
        description:
          "Declare a secret that the user enters in Settings, or change how an existing secret is used. Returns its state, never its value.",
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
  const base = createBashTool();
  return defineTool({
    ...base,
    description: `${base.description} To give the command secrets, map environment variable names to secret keys in secrets.`,
    parameters: Type.Object({
      ...base.parameters.properties,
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
