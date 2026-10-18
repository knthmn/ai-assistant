import { chatRouter } from "@/server/endpoints/chat.router";
import { commonProcedure } from "@/server/endpoints/procedure";

export const appRouter = {
  ping: commonProcedure.handler(() => "pong"),
  chat: chatRouter,
};
