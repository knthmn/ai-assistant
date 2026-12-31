import { eventIterator } from "@orpc/server";

import {
  AnswerLoginInput,
  EndpointDraft,
  type EndpointErrorType,
  EndpointModelListDto,
  EndpointModelListInput,
  ModelLoginEvent,
  ModelLoginInput,
  ModelSettingsDto,
  ModelStatusDto,
  ProviderDraft,
  ProviderTestDto,
  EndpointRemoveInput,
  RemoveProviderInput,
  TierSlotSetInput,
} from "@/definitions/models.defn";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const MODEL_SETTINGS_UNAVAILABLE = {
  status: 500,
  message: "Model settings are unavailable",
};
const MODEL_NOT_FOUND = { status: 404, message: "The model does not exist" };
const UNSUPPORTED_THINKING_LEVEL = {
  status: 400,
  message: "The model does not support this thinking level",
};
const LOGIN_NOT_WAITING = {
  status: 409,
  message: "The sign-in is not waiting for a code",
};
const SAME_FALLBACK = {
  status: 400,
  message: "The fallback must differ from the primary model",
};
const MEDIUM_REQUIRED = {
  status: 400,
  message: "The medium tier needs a primary model",
};
const PRIMARY_REQUIRED = {
  status: 400,
  message: "The tier needs a primary model before a fallback",
};
const INVALID_OPTIONS = {
  status: 400,
  message: "The options do not match the provider",
};
const API_KEY_NOT_SUPPORTED = {
  status: 400,
  message: "The provider does not accept an API key",
};

const ENDPOINT_NOT_FOUND = {
  status: 404,
  message: "The endpoint does not exist",
};
const DUPLICATE_NAME = {
  status: 409,
  message: "Another endpoint has this name",
};
const TOO_MANY_ENDPOINTS = {
  status: 400,
  message: "There are too many endpoints",
};
const ENDPOINT_ERRORS: Record<
  EndpointErrorType,
  { status: number; message: string }
> = {
  MODEL_SETTINGS_UNAVAILABLE,
  ENDPOINT_NOT_FOUND,
  DUPLICATE_NAME,
  TOO_MANY_ENDPOINTS,
};

export const modelsRouter = {
  get: authedProcedure
    .errors({ MODEL_SETTINGS_UNAVAILABLE })
    .output(ModelSettingsDto)
    .handler(async ({ context, errors }) =>
      unwrapOrThrowORPC(await context.cradle.modelSettings.get(), errors),
    ),
  refreshCatalog: authedProcedure
    .errors({ MODEL_SETTINGS_UNAVAILABLE })
    .output(ModelSettingsDto)
    .handler(async ({ context, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelSettings.refreshCatalog(),
        errors,
      ),
    ),
  status: authedProcedure
    .output(ModelStatusDto)
    .handler(async ({ context }) => ({
      ready: await context.cradle.modelSettings.isReady(),
    })),
  setTierSlot: authedProcedure
    .errors({
      MODEL_SETTINGS_UNAVAILABLE,
      MODEL_NOT_FOUND,
      UNSUPPORTED_THINKING_LEVEL,
      SAME_FALLBACK,
      MEDIUM_REQUIRED,
      PRIMARY_REQUIRED,
    })
    .input(TierSlotSetInput)
    .output(ModelSettingsDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelSettings.setTierSlot(input),
        errors,
      ),
    ),
  saveProvider: authedProcedure
    .errors({
      MODEL_SETTINGS_UNAVAILABLE,
      API_KEY_NOT_SUPPORTED,
      INVALID_OPTIONS,
    })
    .input(ProviderDraft)
    .output(ModelSettingsDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelSettings.saveProvider(input),
        errors,
      ),
    ),
  testProvider: authedProcedure
    .errors({
      MODEL_SETTINGS_UNAVAILABLE,
      API_KEY_NOT_SUPPORTED,
      INVALID_OPTIONS,
    })
    .input(ProviderDraft)
    .output(ProviderTestDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelSettings.testProvider(input),
        errors,
      ),
    ),
  removeProvider: authedProcedure
    .errors({ MODEL_SETTINGS_UNAVAILABLE })
    .input(RemoveProviderInput)
    .output(ModelSettingsDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelSettings.removeProvider(input.provider),
        errors,
      ),
    ),
  saveEndpoint: authedProcedure
    .errors(ENDPOINT_ERRORS)
    .input(EndpointDraft)
    .output(ModelSettingsDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelSettings.saveEndpoint(input),
        errors,
      ),
    ),
  removeEndpoint: authedProcedure
    .errors(ENDPOINT_ERRORS)
    .input(EndpointRemoveInput)
    .output(ModelSettingsDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelSettings.removeEndpoint(input.id),
        errors,
      ),
    ),
  testEndpoint: authedProcedure
    .errors(ENDPOINT_ERRORS)
    .input(EndpointDraft)
    .output(ProviderTestDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelSettings.testEndpoint(input),
        errors,
      ),
    ),
  listEndpointModels: authedProcedure
    .errors(ENDPOINT_ERRORS)
    .input(EndpointModelListInput)
    .output(EndpointModelListDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelSettings.listEndpointModels(input),
        errors,
      ),
    ),
  login: authedProcedure
    .input(ModelLoginInput)
    .output(eventIterator(ModelLoginEvent))
    .handler(async function* ({ context, input, signal }) {
      yield* context.cradle.modelRuntime.logins.run(
        input.provider,
        input.method,
        signal,
      );
    }),
  answerLogin: authedProcedure
    .errors({ LOGIN_NOT_WAITING })
    .input(AnswerLoginInput)
    .handler(({ context, input, errors }) => {
      if (
        !context.cradle.modelRuntime.logins.answer(input.flowId, input.value)
      ) {
        throw errors.LOGIN_NOT_WAITING();
      }
    }),
};
