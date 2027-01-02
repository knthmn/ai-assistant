import { activityRouter } from "@/server/endpoints/activity.router";
import { authRouter } from "@/server/endpoints/auth.router";
import { browserRouter } from "@/server/endpoints/browser.router";
import { chatRouter } from "@/server/endpoints/chat.router";
import { instructionsRouter } from "@/server/endpoints/instructions.router";
import { memoryRouter } from "@/server/endpoints/memory.router";
import { modelsRouter } from "@/server/endpoints/models.router";
import { oauthRouter } from "@/server/endpoints/oauth.router";
import { pushRouter } from "@/server/endpoints/push.router";
import { secretRouter } from "@/server/endpoints/secret.router";
import { serverRouter } from "@/server/endpoints/server.router";
import { skillRouter } from "@/server/endpoints/skill.router";
import { timerRouter } from "@/server/endpoints/timer.router";
import { watchRouter } from "@/server/endpoints/watch.router";
import { webhookRouter } from "@/server/endpoints/webhook.router";
import { webSettingsRouter } from "@/server/endpoints/webSettings.router";

export const appRouter = {
  activity: activityRouter,
  auth: authRouter,
  chat: chatRouter,
  instructions: instructionsRouter,
  memory: memoryRouter,
  models: modelsRouter,
  oauth: oauthRouter,
  push: pushRouter,
  secret: secretRouter,
  server: serverRouter,
  skill: skillRouter,
  timer: timerRouter,
  watch: watchRouter,
  webSettings: webSettingsRouter,
  browser: browserRouter,
  webhook: webhookRouter,
};
