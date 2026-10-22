import { BrowserStatusDto } from "@/definitions/browser.defn";
import { authedProcedure } from "@/server/endpoints/procedure";

export const browserRouter = {
  status: authedProcedure
    .output(BrowserStatusDto)
    .handler(({ context }) => context.cradle.browser.status()),
};
