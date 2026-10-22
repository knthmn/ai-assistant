import * as z from "zod";

import {
  WebhookDto,
  WebhookIdInput,
  WebhookListDto,
  WebhookSecretInput,
  webhookSecretProblems,
} from "@/definitions/webhook.defn";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const WEBHOOK_NOT_FOUND = {
  status: 404,
  message: "The webhook does not exist",
};
const SECRET_MANAGED_BY_AGENT = {
  status: 409,
  message: "The assistant manages the signing secret of this webhook",
};
const INVALID_WEBHOOK_SECRET = {
  status: 400,
  message: "The signing secret is not valid",
  data: z.object({ problem: z.enum(webhookSecretProblems) }),
};

export const webhookRouter = {
  list: authedProcedure
    .output(WebhookListDto)
    .handler(({ context }) => context.cradle.webhook.list()),
  delete: authedProcedure
    .errors({ WEBHOOK_NOT_FOUND })
    .input(WebhookIdInput)
    .output(z.void())
    .handler(({ context, input, errors }) => {
      unwrapOrThrowORPC(context.cradle.webhook.delete(input), errors);
    }),
  setSecret: authedProcedure
    .errors({
      WEBHOOK_NOT_FOUND,
      SECRET_MANAGED_BY_AGENT,
      INVALID_WEBHOOK_SECRET,
    })
    .input(WebhookSecretInput)
    .output(WebhookDto)
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(context.cradle.webhook.setUserSecret(input), errors),
    ),
  deleteSecret: authedProcedure
    .errors({ WEBHOOK_NOT_FOUND, SECRET_MANAGED_BY_AGENT })
    .input(WebhookIdInput)
    .output(WebhookDto)
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(context.cradle.webhook.deleteUserSecret(input), errors),
    ),
};
