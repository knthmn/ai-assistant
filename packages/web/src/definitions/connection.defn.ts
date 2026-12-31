import * as z from "zod";

import {
  OAuthClientInput,
  OAuthRenameInput,
  OAuthRevisionInput,
} from "./oauth.defn.ts";

export const connectionProviders = ["google", "notion", "outlook"] as const;
export type ConnectionProvider = (typeof connectionProviders)[number];
export const oauthProviders = ["google", "outlook"] as const;
export const tokenProviders = ["notion"] as const;
export const ConnectionAccess = z.object({
  read: z.boolean(),
  write: z.boolean(),
  send: z.boolean(),
  fileRead: z.boolean().optional(),
  fileWrite: z.boolean().optional(),
  commands: z.boolean(),
});
export type ConnectionAccess = z.infer<typeof ConnectionAccess>;
export const defaultAccess: ConnectionAccess = {
  read: true,
  write: false,
  send: false,
  commands: false,
};
export const mailPermissions = ["read", "write", "send"] as const;
export const filePermissions = ["fileRead", "fileWrite"] as const;
export const toolPermissions = [
  ...mailPermissions,
  ...filePermissions,
] as const;
export type Permission = (typeof toolPermissions)[number];
export const apiServices = [
  "mail",
  "calendar",
  "notion",
  "drive",
  "sheets",
] as const;
export type ApiService = (typeof apiServices)[number];
export const ConnectionDto = OAuthRevisionInput.extend({
  ref: z.string(),
  provider: z.enum(connectionProviders),
  name: z.string(),
  account: z.string(),
  clientId: z.string().optional(),
  personal: z.boolean().optional(),
  secretExpires: z.iso.date().optional(),
  access: ConnectionAccess,
  status: z.enum(["connected", "reconnect", "client", "expired", "approval"]),
  missing: z.array(z.enum(apiServices)),
  declined: z.array(z.enum(toolPermissions)).optional(),
  partial: z.array(z.enum(toolPermissions)).optional(),
  granted: z.array(z.enum(toolPermissions)).optional(),
});
export type ConnectionDto = z.infer<typeof ConnectionDto>;
export const ConnectionListDto = z.object({
  redirectUri: z.string(),
  connections: z.array(ConnectionDto),
});
export type ConnectionListDto = z.infer<typeof ConnectionListDto>;
const client = OAuthClientInput.pick({ clientId: true }).extend({
  secretExpires: ConnectionDto.shape.secretExpires,
  clientSecret: z
    .string()
    .trim()
    .min(1)
    .max(16384)
    .regex(/^[^\0]+$/u),
});
export const ConnectionToken = z
  .string()
  .trim()
  .max(1024)
  .regex(/^[\x21-\x7e]+$/u);
export const ConnectionActionInput = z.discriminatedUnion("action", [
  client.extend({
    action: z.literal("create"),
    provider: z.enum(oauthProviders),
    access: ConnectionAccess,
  }),
  z.object({
    action: z.literal("connect"),
    provider: z.enum(tokenProviders),
    token: ConnectionToken,
    access: ConnectionAccess,
  }),
  OAuthRevisionInput.extend({
    action: z.literal("token"),
    token: ConnectionToken,
  }),
  OAuthRevisionInput.extend({
    action: z.literal("access"),
    access: ConnectionAccess,
    signIn: z.boolean(),
  }),
  OAuthRevisionInput.extend({
    action: z.literal("disconnect"),
    watchCount: z.number().int().nonnegative().optional(),
  }),
  OAuthRenameInput.extend({ action: z.literal("rename") }),
  OAuthClientInput.extend({
    action: z.literal("client"),
    clientSecret: client.shape.clientSecret.optional(),
    secretExpires: client.shape.secretExpires,
  }),
]);
export type ConnectionActionInput = z.infer<typeof ConnectionActionInput>;
export const ConnectionResultDto = z.object({
  url: z.string().optional(),
  revocationFailed: z.boolean().optional(),
  existingId: z.string().optional(),
});
export type ConnectionResultDto = z.infer<typeof ConnectionResultDto>;
export function needsSignIn(
  connection: ConnectionDto,
  access: ConnectionAccess,
) {
  const { granted } = connection;
  return (
    granted !== undefined &&
    toolPermissions.some(
      (key) =>
        !!access[key] &&
        !connection.access[key] &&
        !connection.declined?.includes(key) &&
        (!granted.includes(key) || connection.partial?.includes(key)),
    )
  );
}
export function removedGrant(
  connection: ConnectionDto,
  access: ConnectionAccess,
) {
  return (
    connection.granted?.some(
      (key) =>
        !access[key] &&
        !(
          connection.provider === "outlook" &&
          key === "read" &&
          access.write
        ) &&
        !(key === "fileRead" && access.fileWrite),
    ) ?? false
  );
}
export function retainsAccess(
  connection: ConnectionDto,
  access: ConnectionAccess,
) {
  return access.commands && removedGrant(connection, access);
}

export function secretDays(connection: ConnectionDto) {
  if (!connection.secretExpires) return null;
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return (Date.parse(connection.secretExpires) - today) / 86_400_000;
}
