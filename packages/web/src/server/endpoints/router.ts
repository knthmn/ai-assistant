import { authRouter } from "@/server/endpoints/auth.router";
import { chatRouter } from "@/server/endpoints/chat.router";

export const appRouter = {
  auth: authRouter,
  chat: chatRouter,
};
