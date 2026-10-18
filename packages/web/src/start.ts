import {
  createMiddleware,
  createStart,
  getGlobalStartContext,
} from "@tanstack/react-start";

import { getServerEnv } from "@/env";
import { createI18n } from "@/lib/lingui";
import { handleRequestLocaleCookies } from "@/lib/lingui.server";
import { createAppContainer } from "@/server/container";

const container = createAppContainer(getServerEnv());

const containerInjectionMiddleware = createMiddleware().server(({ next }) =>
  next({
    context: { container },
  }),
);

const localeMiddleware = createMiddleware().server(async ({ next }) => {
  const locale = handleRequestLocaleCookies();
  const i18n = await createI18n(locale);
  return await next({ context: { locale, i18n } });
});

export type AppStartContext = NonNullable<
  ReturnType<typeof getGlobalStartContext>
>;

export const startInstance = createStart(() => {
  return {
    defaultSsr: false,
    requestMiddleware: [containerInjectionMiddleware, localeMiddleware],
  };
});
