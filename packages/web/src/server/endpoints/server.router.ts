import { ServerInfoDto } from "@/definitions/server.defn";
import { commonProcedure } from "@/server/endpoints/procedure";

export const serverRouter = {
  info: commonProcedure
    .output(ServerInfoDto)
    .handler(() => ({ product: "ai-assistant" as const })),
};
