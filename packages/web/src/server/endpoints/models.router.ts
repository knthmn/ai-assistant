import { eventIterator } from "@orpc/server";

import {
  AnswerLoginInput,
  ModelLoginEvent,
  ModelLoginInput,
  ModelSettingsDto,
  ModelStatusDto,
  ProviderDraft,
  ProviderTestDto,
  RemoveProviderInput,
  SetModelsInput,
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
const INVALID_OPTIONS = {
  status: 400,
  message: "The options do not match the provider",
};
const API_KEY_NOT_SUPPORTED = {
  status: 400,
  message: "The provider does not accept an API key",
};

export const modelsRouter = {
  get: authedProcedure
    .errors({ MODEL_SETTINGS_UNAVAILABLE })
    .output(ModelSettingsDto)
    .handler(async ({ context, errors }) =>
      unwrapOrThrowORPC(await context.cradle.modelSettings.get(), errors),
    ),
  status: authedProcedure
    .output(ModelStatusDto)
    .handler(async ({ context }) => ({
      ready: await context.cradle.modelSettings.isReady(),
    })),
  setModels: authedProcedure
    .errors({
      MODEL_SETTINGS_UNAVAILABLE,
      MODEL_NOT_FOUND,
      UNSUPPORTED_THINKING_LEVEL,
      SAME_FALLBACK,
    })
    .input(SetModelsInput)
    .output(ModelSettingsDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelSettings.setModels(input),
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
