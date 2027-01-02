import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import * as z from "zod";

function isObject(value: unknown) {
  return typeof value === "object" && value !== null;
}

function isCredentialResponse(value: unknown) {
  if (!isObject(value)) return false;
  const { id } = value as { id?: unknown };
  return typeof id === "string" && id.length > 0 && id.length <= 1000;
}

const setupToken = z.string().min(1).max(100);
const challengeId = z.string().min(1).max(1000);

export const AuthStatusDto = z.object({
  signedIn: z.boolean(),
  accountId: z.string().nullable(),
  uiBuild: z.string(),
});
export type AuthStatusDto = z.infer<typeof AuthStatusDto>;

export const PasskeyRegistrationOptionsInput = z.object({ token: setupToken });
export type PasskeyRegistrationOptionsInput = z.infer<
  typeof PasskeyRegistrationOptionsInput
>;

export const PasskeyRegistrationOptionsDto = z.object({
  challengeId: z.string(),
  options: z.custom<PublicKeyCredentialCreationOptionsJSON>(isObject),
});
export type PasskeyRegistrationOptionsDto = z.infer<
  typeof PasskeyRegistrationOptionsDto
>;

export const PasskeyCreateInput = z.object({
  token: setupToken,
  challengeId,
  response: z.custom<RegistrationResponseJSON>(isCredentialResponse),
});
export type PasskeyCreateInput = z.infer<typeof PasskeyCreateInput>;

export const PasskeyAuthenticationOptionsDto = z.object({
  challengeId: z.string(),
  options: z.custom<PublicKeyCredentialRequestOptionsJSON>(isObject),
});
export type PasskeyAuthenticationOptionsDto = z.infer<
  typeof PasskeyAuthenticationOptionsDto
>;

export const SessionCreateInput = z.object({
  challengeId,
  response: z.custom<AuthenticationResponseJSON>(isCredentialResponse),
});
export type SessionCreateInput = z.infer<typeof SessionCreateInput>;
