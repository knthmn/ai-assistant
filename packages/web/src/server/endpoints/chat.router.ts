import {
  MessageCreateInput,
  MessageDto,
  MessagePageDto,
  MessageQuery,
} from "@/definitions/message.defn";
import { commonProcedure } from "@/server/endpoints/procedure";

export const chatRouter = {
  list: commonProcedure
    .input(MessageQuery)
    .output(MessagePageDto)
    .handler(({ context, input }) => context.cradle.message.list(input)),
  send: commonProcedure
    .input(MessageCreateInput)
    .output(MessageDto)
    .handler(({ context, input }) => {
      const message = context.cradle.message.append({
        author: "user",
        text: input.text,
      });
      void context.cradle.assistant.replyTo(message);
      return message;
    }),
};
