import { authRouter } from "@/server/endpoints/auth.router";
import { chatRouter } from "@/server/endpoints/chat.router";
import { secretRouter } from "@/server/endpoints/secret.router";
import { webSettingsRouter } from "@/server/endpoints/webSettings.router";

export const appRouter = {
  auth: authRouter,
  chat: chatRouter,
  secret: secretRouter,
  webSettings: webSettingsRouter,
};
