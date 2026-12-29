import * as z from "zod";

export const secretModes = ["inject", "reveal"] as const;
export const SecretMode = z.enum(secretModes);
export type SecretMode = z.infer<typeof SecretMode>;

export const SECRET_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const SECRET_GROUP_MAX_LENGTH = 64;
export const SECRET_DESCRIPTION_MAX_LENGTH = 200;
export const SECRET_VALUE_MIN_LENGTH = 8;
export const SECRET_VALUE_MAX_BYTES = 8 * 1024;

export function secretHostCovered(host: string, patterns: string[]) {
  return patterns.some(
    (pattern) =>
      pattern === host ||
      (pattern.startsWith("*.") && host.endsWith(pattern.slice(1))),
  );
}

export const SecretProposal = z.object({
  key: z.string(),
  description: z.string(),
  group: z.string(),
  delete: z.boolean(),
  source: z.enum(["generate", "command"]).nullable(),
  mode: SecretMode,
  hosts: z.array(z.string()),
});

export type SecretProposal = z.infer<typeof SecretProposal>;

export const SecretDto = z.object({
  id: z.string(),
  revision: z.int(),
  key: z.string(),
  description: z.string(),
  group: z.string(),
  mode: SecretMode,
  hosts: z.array(z.string()),
  valueSet: z.boolean(),
  valueSetAt: z.date().nullable(),
  pending: SecretProposal.nullable(),
});
export type SecretDto = z.infer<typeof SecretDto>;

export const SecretListDto = z.array(SecretDto);
export type SecretListDto = z.infer<typeof SecretListDto>;

export const SECRET_PLACEHOLDER_PREFIX = "AIA_SECRET_";

export const secretValueProblems = [
  "empty",
  "short",
  "long",
  "nul",
  "placeholder",
] as const;
export type SecretValueProblem = (typeof secretValueProblems)[number];

export function findSecretValueProblem(
  value: string,
): SecretValueProblem | undefined {
  if (value.length === 0) return "empty";
  if (value.length < SECRET_VALUE_MIN_LENGTH) return "short";
  if (new TextEncoder().encode(value).byteLength > SECRET_VALUE_MAX_BYTES) {
    return "long";
  }
  if (value.includes("\0")) return "nul";
  if (value.includes(SECRET_PLACEHOLDER_PREFIX)) return "placeholder";
  return undefined;
}

export const SecretRevisionInput = z.object({
  id: z.string().min(1),
  revision: z.int().min(1),
});
export type SecretRevisionInput = z.infer<typeof SecretRevisionInput>;

export const SecretValueInput = SecretRevisionInput.extend({
  value: z.string().max(SECRET_VALUE_MAX_BYTES),
});
export type SecretValueInput = z.infer<typeof SecretValueInput>;
