import {
  AuthStatusDto,
  PasskeyAuthenticationOptionsDto,
  PasskeyCreateInput,
  PasskeyRegistrationOptionsDto,
  PasskeyRegistrationOptionsInput,
  SessionCreateInput,
} from "@/definitions/auth.defn";
import { UI_BUILD } from "@/lib/uiBuild";
import {
  clearedSessionCookie,
  sessionCookie,
} from "@/server/auth/sessionCookie";
import type { Cradle } from "@/server/cradle";
import {
  authedProcedure,
  commonProcedure,
  resolveSession,
} from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const SETUP_TOKEN_INVALID = { status: 400 };
const CHALLENGE_INVALID = { status: 400 };
const PASSKEY_UNKNOWN = { status: 401 };
const VERIFICATION_FAILED = { status: 401 };

export const authRouter = {
  status: commonProcedure
    .output(AuthStatusDto)
    .handler(({ context }) =>
      authStatus(context.cradle, resolveSession(context) !== null),
    ),
  setupOptions: commonProcedure
    .errors({ SETUP_TOKEN_INVALID })
    .input(PasskeyRegistrationOptionsInput)
    .output(PasskeyRegistrationOptionsDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.auth.setupOptions(input.token),
        errors,
      ),
    ),
  setup: commonProcedure
    .errors({
      SETUP_TOKEN_INVALID,
      CHALLENGE_INVALID,
      VERIFICATION_FAILED,
    })
    .input(PasskeyCreateInput)
    .output(AuthStatusDto)
    .handler(async ({ context, input, errors }) => {
      const token = unwrapOrThrowORPC(
        await context.cradle.auth.finishSetup(input),
        errors,
      );
      context.resHeaders?.append(
        "Set-Cookie",
        sessionCookie(token, context.cradle.appOrigin),
      );
      return authStatus(context.cradle, true);
    }),
  signInOptions: commonProcedure
    .output(PasskeyAuthenticationOptionsDto)
    .handler(({ context }) => context.cradle.auth.signInOptions()),
  signIn: commonProcedure
    .errors({
      CHALLENGE_INVALID,
      PASSKEY_UNKNOWN,
      VERIFICATION_FAILED,
    })
    .input(SessionCreateInput)
    .output(AuthStatusDto)
    .handler(async ({ context, input, errors }) => {
      const token = unwrapOrThrowORPC(
        await context.cradle.auth.signIn(input),
        errors,
      );
      context.resHeaders?.append(
        "Set-Cookie",
        sessionCookie(token, context.cradle.appOrigin),
      );
      return authStatus(context.cradle, true);
    }),
  signOut: authedProcedure.output(AuthStatusDto).handler(({ context }) => {
    context.cradle.auth.signOut(context.session.token);
    context.resHeaders?.append(
      "Set-Cookie",
      clearedSessionCookie(context.cradle.appOrigin),
    );
    return authStatus(context.cradle, false);
  }),
};

function authStatus(cradle: Cradle, signedIn: boolean): AuthStatusDto {
  return {
    signedIn,
    accountId: signedIn ? cradle.auth.accountId() : null,
    uiBuild: UI_BUILD,
  };
}
