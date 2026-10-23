import type {
  Api,
  Model,
  Provider,
  SimpleStreamOptions,
  StreamOptions,
} from "@earendil-works/pi-ai";

import type { ModelProviderId } from "@/definitions/models.defn";
import type { ModelSettings } from "@/server/models/ModelSettingsStore";

type Payload = Record<string, unknown>;

export type RequestPolicy = {
  host?: { from: string; to: string };
  payload?: (payload: Payload) => Payload;
};

export function requestPolicy(
  provider: ModelProviderId,
  settings: ModelSettings,
): RequestPolicy {
  switch (provider) {
    case "openrouter": {
      const { region, zdr, denyDataCollection } = settings.providers.openrouter;
      const routing = {
        ...(zdr ? { zdr: true } : {}),
        ...(denyDataCollection ? { data_collection: "deny" } : {}),
      };
      return {
        ...(region === "global"
          ? {}
          : { host: { from: "openrouter.ai", to: `${region}.openrouter.ai` } }),
        ...(Object.keys(routing).length === 0
          ? {}
          : {
              payload: (payload) => ({
                ...payload,
                provider: { ...asPayload(payload["provider"]), ...routing },
              }),
            }),
      };
    }
    case "anthropic": {
      const { inferenceGeo } = settings.providers.anthropic;
      return inferenceGeo === "global"
        ? {}
        : {
            payload: (payload) => ({ ...payload, inference_geo: inferenceGeo }),
          };
    }
    case "openai": {
      const { region } = settings.providers.openai;
      return region === "global"
        ? {}
        : { host: { from: "api.openai.com", to: `${region}.api.openai.com` } };
    }
    default:
      return {};
  }
}

function asPayload(value: unknown): Payload {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Payload)
    : {};
}

function withHost<TApi extends Api>(
  model: Model<TApi>,
  host: RequestPolicy["host"],
): Model<TApi> {
  if (host === undefined) return model;
  const url = new URL(model.baseUrl);
  if (url.hostname !== host.from) return model;
  url.hostname = host.to;
  return { ...model, baseUrl: url.toString().replace(/\/$/, "") };
}

function withPayload<T extends StreamOptions | SimpleStreamOptions>(
  options: T | undefined,
  payload: RequestPolicy["payload"],
): T | undefined {
  if (payload === undefined) return options;
  const previous = options?.onPayload;
  return {
    ...options,
    onPayload: async (params: unknown, model: Model<Api>) => {
      const replaced = await previous?.(params, model);
      const current = replaced ?? params;
      return typeof current === "object" &&
        current !== null &&
        !Array.isArray(current)
        ? payload(current as Payload)
        : current;
    },
  } as T;
}

export function withRequestPolicy<TApi extends Api>(
  provider: Provider<TApi>,
  policy: () => RequestPolicy,
): Provider<TApi> {
  return {
    ...provider,
    stream(model, context, options) {
      const { host, payload } = policy();
      return provider.stream(
        withHost(model, host),
        context,
        withPayload(options, payload),
      );
    },
    streamSimple(model, context, options) {
      const { host, payload } = policy();
      return provider.streamSimple(
        withHost(model, host),
        context,
        withPayload(options, payload),
      );
    },
  };
}
