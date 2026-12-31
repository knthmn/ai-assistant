import * as z from "zod";

import {
  ConnectionIdInput,
  PushSetupInput,
  WatchIdInput,
  WatchListDto,
} from "@/definitions/watch.defn";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const WATCH_NOT_FOUND = { status: 404, message: "The watch does not exist" };
const CONNECTION_NOT_FOUND = {
  status: 404,
  message: "The connection does not exist",
};
const PUSH_TOPIC_REJECTED = {
  status: 400,
  message: "Google cannot publish to this topic",
};
const PUSH_UNAVAILABLE = { status: 503, message: "Google did not answer" };

export const watchRouter = {
  list: authedProcedure
    .output(WatchListDto)
    .handler(({ context }) => context.cradle.watch.list()),
  delete: authedProcedure
    .errors({ WATCH_NOT_FOUND })
    .input(WatchIdInput)
    .output(z.void())
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(await context.cradle.watch.delete(input.id), errors);
    }),
  setPush: authedProcedure
    .errors({ CONNECTION_NOT_FOUND, PUSH_TOPIC_REJECTED, PUSH_UNAVAILABLE })
    .input(PushSetupInput)
    .output(z.void())
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(await context.cradle.watch.setPush(input), errors);
    }),
  removePush: authedProcedure
    .input(ConnectionIdInput)
    .output(z.void())
    .handler(({ context, input }) => {
      context.cradle.watch.removePush(input.connectionId);
    }),
};
