import * as z from "zod";

import {
  PushDeviceDeleteInput,
  PushDeviceDto,
  PushDeviceListDto,
  PushDeviceUpdateInput,
  PushSubscribeInput,
} from "@/definitions/push.defn";
import { hashToken } from "@/server/auth/tokens";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const PUSH_DEVICE_NOT_FOUND = {
  status: 404,
  message: "The push device does not exist",
};
const PUSH_FAILED = { status: 502, message: "The test notification failed" };

export const pushRouter = {
  vapidKey: authedProcedure
    .output(z.object({ publicKey: z.string() }))
    .handler(({ context }) => ({
      publicKey: context.cradle.push.vapidPublicKey(),
    })),
  list: authedProcedure
    .output(PushDeviceListDto)
    .handler(({ context }) =>
      context.cradle.push.list(hashToken(context.session.token)),
    ),
  subscribe: authedProcedure
    .input(PushSubscribeInput)
    .output(PushDeviceDto)
    .handler(({ context, input }) =>
      context.cradle.push.subscribe(
        hashToken(context.session.token),
        input,
        context.headers.get("user-agent"),
      ),
    ),
  update: authedProcedure
    .errors({ PUSH_DEVICE_NOT_FOUND })
    .input(PushDeviceUpdateInput)
    .output(PushDeviceDto)
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(
        context.cradle.push.update(hashToken(context.session.token), input),
        errors,
      ),
    ),
  delete: authedProcedure
    .errors({ PUSH_DEVICE_NOT_FOUND })
    .input(PushDeviceDeleteInput)
    .output(z.void())
    .handler(({ context, input, errors }) => {
      unwrapOrThrowORPC(context.cradle.push.delete(input.id), errors);
    }),
  test: authedProcedure
    .errors({ PUSH_DEVICE_NOT_FOUND, PUSH_FAILED })
    .output(z.void())
    .handler(async ({ context, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.push.sendTest(hashToken(context.session.token)),
        errors,
      );
    }),
};
