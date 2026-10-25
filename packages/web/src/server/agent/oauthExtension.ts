import { Type } from "@earendil-works/pi-ai";
import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import * as z from "zod";

import { OAuthDeclareInput } from "@/definitions/oauth.defn";
import { DOCS_VM_DIR } from "@/server/sandbox/vmPaths";
import type { OAuthService } from "@/server/services/OAuthService";

export function createOAuthExtension(deps: {
  oauth: Pick<OAuthService, "declare" | "list">;
}) {
  return defineExtension({
    name: "oauth",
    tools: [
      defineTool({
        name: "declare_oauth_integration",
        description: `Declare or propose changes to an OAuth integration for the user to approve and link in Settings. Never accepts credentials or returns tokens. Read ${DOCS_VM_DIR}/features/oauth.md before you declare an integration.`,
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
