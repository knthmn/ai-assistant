import type {
  ApiService,
  ConnectionAccess,
  Permission,
} from "@/definitions/connection.defn";
import type { OAuthConfiguration } from "@/definitions/oauth.defn";
import type { ValidateIssuer } from "@/server/oauth/identity";
import type { OAuthHttp, OAuthHttpResponse } from "@/server/oauth/oauthHttp";

import type {
  CalendarClient,
  ClientError,
  CreateClient,
  MailClient,
  NotionClient,
} from "./clients/contracts";
import type { createGoogleDrive } from "./clients/googleDrive";
import type { createGoogleSheets } from "./clients/googleSheets";
export type Clients = {
  drive: ReturnType<typeof createGoogleDrive>;
  sheets: ReturnType<typeof createGoogleSheets>;
  mail: MailClient;
  calendar: CalendarClient;
  notion: NotionClient;
};
export type RequestContext = {
  ref: string;
  service: ApiService;
  permissions: readonly Permission[];
  readable: boolean;
  method: string;
  url: URL;
};
export type OAuthCredential = {
  type: "oauth";
  configuration: OAuthConfiguration;
  tokenHttp?(http: OAuthHttp): OAuthHttp;
  validateIssuer?: ValidateIssuer;
  scopes(access: ConnectionAccess): string[];
  grantedKeys(scopes: string[]): Permission[];
};
export type TokenCheck =
  | { type: "ok"; key: string; name: string; account: string }
  | { type: "rejected" | "personal" | "unavailable" };
export type TokenCredential = {
  type: "token";
  check(http: OAuthHttp, token: string): Promise<TokenCheck>;
};
export type Provider = {
  label: string;
  permissions: readonly Permission[];
  personal?(identityKey: string | null): boolean;
  uploadHost?: string;
  retryRejectedWrites?: boolean;
  hosts: Partial<Record<ApiService, string>>;
  timeoutMs?: Partial<Record<ApiService, number>>;
  clients: { [Service in ApiService]?: CreateClient<Clients[Service]> };
  credential: OAuthCredential | TokenCredential;
  granted(scopes: string[], service: ApiService, key: Permission): boolean;
  messages: { reconnect: string; rejected: string };
  retryDelay?(
    response: OAuthHttpResponse,
    context: RequestContext,
    attempt: number,
  ): number | undefined;
  errorCode?(body: unknown): string | undefined;
  failure(response: OAuthHttpResponse, context: RequestContext): ClientError;
};
