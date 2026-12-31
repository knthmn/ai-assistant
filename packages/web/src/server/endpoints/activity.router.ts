import { EventPublisher, eventIterator } from "@orpc/server";

import {
  type ActivityChangedEvent,
  ActivityEventDto,
  ActivityOverviewDto,
  ActivityOverviewInput,
  ActivityPageDto,
  ActivityQuery,
  ActivitySearchDto,
  ActivitySearchInput,
} from "@/definitions/activity.defn";
import {
  CHAT_STREAM_HEARTBEAT_MS,
  CHAT_STREAM_LIFETIME_MS,
} from "@/definitions/message.defn";
import { authedProcedure } from "@/server/endpoints/procedure";

export const activityRouter = {
  list: authedProcedure
    .input(ActivityQuery)
    .output(ActivityPageDto)
    .handler(({ context, input }) => context.cradle.activity.list(input)),
  overview: authedProcedure
    .input(ActivityOverviewInput)
    .output(ActivityOverviewDto)
    .handler(({ context, input }) => context.cradle.activity.overview(input)),
  search: authedProcedure
    .input(ActivitySearchInput)
    .output(ActivitySearchDto)
    .handler(({ context, input }) => context.cradle.activity.search(input)),
  stream: authedProcedure
    .output(eventIterator(ActivityEventDto))
    .handler(async function* ({ context, signal }) {
      const { activity, activityEvents, auth } = context.cradle;
      const openedAt = Date.now();
      const local = new EventPublisher<{
        signal: ActivityChangedEvent | "heartbeat";
      }>();
      const live = local.subscribe("signal", { signal });
      const unsubscribe = activityEvents.subscribe("activity", (event) => {
        local.publish("signal", event);
      });
      const heartbeat = setInterval(() => {
        local.publish("signal", "heartbeat");
      }, CHAT_STREAM_HEARTBEAT_MS);

      try {
        yield { type: "ready", latestId: activity.latestId() };
        for await (const event of live) {
          if (event === "heartbeat") {
            if (!auth.hasSession(context.session.token)) return;
            if (Date.now() - openedAt >= CHAT_STREAM_LIFETIME_MS) return;
            yield { type: "heartbeat" };
          } else {
            yield event;
          }
        }
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
        await live.return(undefined);
      }
    }),
};
