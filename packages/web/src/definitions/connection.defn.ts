import * as z from "zod";

import {
  OAuthClientInput,
  OAuthRenameInput,
  OAuthRevisionInput,
} from "./oauth.defn.ts";

export const connectionProviders = ["google"] as const;
export type ConnectionProvider = (typeof connectionProviders)[number];
export const ConnectionAccess = z.object({
  read: z.boolean(),
  write: z.boolean(),
  send: z.boolean(),
  commands: z.boolean(),
});
export type ConnectionAccess = z.infer<typeof ConnectionAccess>;
export const defaultAccess: ConnectionAccess = {
  read: true,
  write: false,
  send: false,
  commands: false,
};
export const toolPermissions = ["read", "write", "send"] as const;
export type Permission = (typeof toolPermissions)[number];
export type ApiService = "mail" | "calendar";
export const ConnectionDto = OAuthRevisionInput.extend({
  ref: z.string(),
  provider: z.enum(connectionProviders),
  name: z.string(),
  account: z.string(),
  clientId: z.string(),
  access: ConnectionAccess,
  status: z.enum(["connected", "reconnect", "client"]),
  missing: z.array(z.enum(["mail", "calendar"])),
  granted: z.array(z.enum(toolPermissions)),
});
export type ConnectionDto = z.infer<typeof ConnectionDto>;
export const ConnectionListDto = z.object({
  redirectUri: z.string(),
  connections: z.array(ConnectionDto),
});
export type ConnectionListDto = z.infer<typeof ConnectionListDto>;
const client = OAuthClientInput.pick({ clientId: true }).extend({
  clientSecret: z
    .string()
    .trim()
    .min(1)
    .max(16384)
    .regex(/^[^\0]+$/u),
});
export const ConnectionActionInput = z.discriminatedUnion("action", [
  client.extend({ action: z.literal("create"), access: ConnectionAccess }),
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
  }),
]);
export type ConnectionActionInput = z.infer<typeof ConnectionActionInput>;
export const ConnectionResultDto = z.object({
  url: z.string().optional(),
  revocationFailed: z.boolean().optional(),
});
export type ConnectionResultDto = z.infer<typeof ConnectionResultDto>;
export function needsSignIn(
  connection: ConnectionDto,
  access: ConnectionAccess,
) {
  return toolPermissions.some(
    (key) =>
      access[key] &&
      !connection.access[key] &&
      !connection.granted.includes(key),
  );
}
export function retainsAccess(
  connection: ConnectionDto,
  access: ConnectionAccess,
) {
  return access.commands && connection.granted.some((key) => !access[key]);
}
