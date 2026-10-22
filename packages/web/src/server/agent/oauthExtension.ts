import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  section,
} from "@earendil-works/pi-durable";
import * as z from "zod";

import { OAuthDeclareInput } from "@/definitions/oauth.defn";
import type { OAuthService } from "@/server/services/OAuthService";

const PROMPT = [
  "OAuth integrations link external accounts. Research the service's current OAuth documentation, then declare its endpoints, protocol configuration, scopes, identity lookup and API hosts with declare_oauth_integration. OpenID Connect discovery can fill in configuration. There are no built-in vendor presets.",
  "Request only the scopes and API hosts the task needs. Do not put client credentials, access tokens or refresh tokens into declarations, chat, commands or files. The user approves the declaration, registers the redirect URI, enters client credentials and connects accounts in Settings. Wait for the user to return to chat.",
  "One integration can link many accounts. Use list_oauth to see each account's immutable oauth:<integrationKey>/<number> reference, granted permissions, missing scopes and status. Partial grants remain usable. Ask the user to reconnect only the accounts that need additional permissions.",
  'For HTTP API access, use a bash secrets binding such as {"TOKEN":"oauth:mail/1"}. The command gets a stable placeholder. The host refreshes and injects a current access token into supported HTTPS headers and query parameters for the approved API hosts.',
  'For protocols such as IMAP XOAUTH2, propose allowReveal in the integration configuration and ask the user to approve it. Then use a bash binding such as {"TOKEN":{"oauth":"oauth:mail/1","mode":"reveal"}}. A reveal token is current at command start but may expire during a long-running command. Use a new binding in another command to get a fresh token.',
  "VM programs must use token-only credentials, without a client secret or refresh token. A token for one API resource may not work for another; declare a separate integration with the correct scopes and resource/audience parameters when needed.",
  "Scope lists replace the requested list. Removing requested scopes does not revoke granted permissions. Other configuration changes wait for Settings approval. Sensitive changes require reconnect; only the user can disconnect or remove integrations.",
  "Exact token values are redacted from tool text, not from all files or network traffic. Do not print, encode or save tokens. Reveal gives the VM full access to the token; approved host patterns do not protect a revealed value from deliberate copying.",
].join("\n");

export function createOAuthExtension(deps: {
  oauth: Pick<OAuthService, "declare" | "list">;
}) {
  return defineExtension({
    name: "oauth",
    sections: [section("oauth", () => PROMPT)],
    tools: [
      defineTool({
        name: "declare_oauth_integration",
        description:
          "Declare or propose changes to an OAuth integration for the user to approve and link in Settings. Never accepts credentials or returns tokens.",
        parameters: Type.Unsafe<OAuthDeclareInput>(
          z.toJSONSchema(OAuthDeclareInput, { io: "input" }),
        ),
        replay: "safe",
        execute: async (input) => {
          const result = await deps.oauth.declare(input);
          return result.isErr()
            ? {
                isError: true,
                output: [{ type: "text", text: result.error.data.message }],
              }
            : {
                output: [{ type: "text", text: JSON.stringify(result.value) }],
              };
        },
      }),
      defineTool({
        name: "list_oauth",
        description:
          "List OAuth integrations, approvals, account references, granted scopes and safe errors. Never returns credentials or token values.",
        parameters: Type.Object({}),
        replay: "safe",
        execute: () =>
          Promise.resolve({
            output: [{ type: "text", text: JSON.stringify(deps.oauth.list()) }],
          }),
      }),
    ],
  });
}
