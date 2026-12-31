import * as z from "zod";

import {
  ConnectionListDto,
  ConnectionActionInput,
  ConnectionResultDto,
} from "@/definitions/connection.defn";
import {
  OAuthAccountDto,
  OAuthClientInput,
  OAuthCompleteInput,
  OAuthCompleteOutput,
  OAuthConnectInput,
  OAuthConnectOutput,
  OAuthDisconnectOutput,
  OAuthIntegrationDto,
  OAuthListDto,
  OAuthRenameInput,
  OAuthRevisionInput,
  type OAuthError,
} from "@/definitions/oauth.defn";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const data = z.object({ message: z.string() });
const oauthErrors = {
  OAUTH_INVALID: {
    status: 400,
    message: "The OAuth request is not valid",
    data,
  },
  OAUTH_NOT_FOUND: {
    status: 404,
    message: "The OAuth integration or account does not exist",
    data,
  },
  OAUTH_CHANGED: {
    status: 409,
    message: "The OAuth integration changed",
    data,
  },
  OAUTH_SECRET_EXPIRED: {
    status: 409,
    message: "The client secret expired",
    data,
  },
  OAUTH_ADMIN_REQUIRED: {
    status: 403,
    message: "An administrator must approve the app",
    data,
  },
  OAUTH_NOT_READY: {
    status: 409,
    message: "The OAuth integration is not ready",
    data,
  },
  OAUTH_FLOW_INVALID: {
    status: 400,
    message: "The OAuth connection cannot be completed",
    data,
  },
  OAUTH_RECONNECT: {
    status: 409,
    message: "The OAuth account must be reconnected",
    data,
  },
  OAUTH_REVEAL_DENIED: {
    status: 403,
    message: "OAuth token reveal is not approved",
    data,
  },
  OAUTH_UPSTREAM: {
    status: 502,
    message: "The OAuth service could not complete the request",
    data,
  },
  OAUTH_DUPLICATE: {
    status: 409,
    message: "This account is already connected",
    data,
  },
  OAUTH_IDENTITY_MISMATCH: {
    status: 409,
    message: "The OAuth account identity does not match",
    data,
  },
} as const satisfies Record<
  OAuthError["type"],
  { status: number; message: string; data: typeof data }
>;

const procedure = authedProcedure
  .errors(oauthErrors)
  .use(({ context, next }) => {
    context.resHeaders?.set("Cache-Control", "no-store");
    return next();
  });

export const oauthRouter = {
  connections: procedure
    .output(ConnectionListDto)
    .handler(({ context }) => context.cradle.connections.list()),
  changeConnection: procedure
    .input(ConnectionActionInput)
    .output(ConnectionResultDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.connections.change(input, context.session.token),
        errors,
      ),
    ),
  list: procedure
    .output(OAuthListDto)
    .handler(({ context }) => context.cradle.oauth.list()),
  approve: procedure
    .input(OAuthRevisionInput)
    .output(OAuthIntegrationDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(await context.cradle.oauth.approve(input), errors),
    ),
  reject: procedure
    .input(OAuthRevisionInput)
    .output(OAuthIntegrationDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(await context.cradle.oauth.reject(input), errors),
    ),
  setClient: procedure
    .input(OAuthClientInput)
    .output(OAuthIntegrationDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(await context.cradle.oauth.setClient(input), errors),
    ),
  clearClientSecret: procedure
    .input(OAuthRevisionInput)
    .output(OAuthIntegrationDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.oauth.clearClientSecret(input),
        errors,
      ),
    ),
  disableReveal: procedure
    .input(OAuthRevisionInput)
    .output(OAuthIntegrationDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.oauth.disableReveal(input),
        errors,
      ),
    ),
  startConnect: procedure
    .input(OAuthConnectInput)
    .output(OAuthConnectOutput)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.oauth.startConnect(input, context.session.token),
        errors,
      ),
    ),
  completeConnect: procedure
    .input(OAuthCompleteInput)
    .output(OAuthCompleteOutput)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.oauth.completeConnect(
          input,
          context.session.token,
        ),
        errors,
      ),
    ),
  renameAccount: procedure
    .input(OAuthRenameInput)
    .output(OAuthAccountDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.oauth.renameAccount(input),
        errors,
      ),
    ),
  disconnectAccount: procedure
    .input(OAuthRevisionInput)
    .output(OAuthDisconnectOutput)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.oauth.disconnectAccount(input),
        errors,
      ),
    ),
  removeIntegration: procedure
    .input(OAuthRevisionInput)
    .output(OAuthDisconnectOutput)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.oauth.removeIntegration(input),
        errors,
      ),
    ),
};
