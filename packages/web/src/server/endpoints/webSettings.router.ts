import {
  WebSettingsDto,
  WebSettingsUpdateInput,
} from "@/definitions/webSettings.defn";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const WEB_SETTINGS_UNAVAILABLE = {
  status: 500,
  message: "Web search settings are unavailable",
};

export const webSettingsRouter = {
  get: authedProcedure
    .errors({ WEB_SETTINGS_UNAVAILABLE })
    .output(WebSettingsDto)
    .handler(({ context, errors }) =>
      unwrapOrThrowORPC(context.cradle.webSettings.get(), errors),
    ),
  update: authedProcedure
    .errors({ WEB_SETTINGS_UNAVAILABLE })
    .input(WebSettingsUpdateInput)
    .output(WebSettingsDto)
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(context.cradle.webSettings.update(input), errors),
    ),
};
