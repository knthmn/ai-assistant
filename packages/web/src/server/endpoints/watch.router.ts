import * as z from "zod";

import {
  ConnectionIdInput,
  PushSetupInput,
  NotionSetupDto,
  NotionTokenCopyInput,
  NotionSetupChangeInput,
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

const SETUP_CHANGED = { status: 409, message: "Watch setup changed" };
const HTTPS_REQUIRED = {
  status: 400,
  message: "Notion requires a public HTTPS address",
};
const setupErrors = { SETUP_CHANGED, HTTPS_REQUIRED, CONNECTION_NOT_FOUND };
export const watchRouter = {
  notionSetup: authedProcedure
    .errors(setupErrors)
    .input(ConnectionIdInput)
    .output(NotionSetupDto)
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(
        context.cradle.notionPush.setup(input.connectionId),
        errors,
      ),
    ),
  changeNotionSetup: authedProcedure
    .errors(setupErrors)
    .input(NotionSetupChangeInput)
    .output(NotionSetupDto)
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(context.cradle.notionPush.change(input), errors),
    ),
  copyNotionToken: authedProcedure
    .errors({ SETUP_CHANGED })
    .input(NotionTokenCopyInput)
    .output(z.object({ token: z.string() }))
    .handler(({ context, input, errors }) =>
      unwrapOrThrowORPC(context.cradle.notionPush.copy(input), errors),
    ),
  retryNotion: authedProcedure
    .errors({
      WATCH_NOT_FOUND,
      INVALID_WATCH: { status: 400, data: z.object({ message: z.string() }) },
      TOO_MANY_WATCHES: { status: 400 },
    })
    .input(WatchIdInput)
    .output(z.void())
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.watch.retryNotion(input.id),
        errors,
      );
    }),
  dismissNotion: authedProcedure
    .input(WatchIdInput)
    .output(z.void())
    .handler(({ context, input }) => {
      context.cradle.watch.dismissNotion(input.id);
    }),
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
