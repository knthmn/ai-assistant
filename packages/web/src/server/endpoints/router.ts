import { commonProcedure } from "@/server/endpoints/procedure";

export const appRouter = {
  ping: commonProcedure.handler(() => "pong"),
};
