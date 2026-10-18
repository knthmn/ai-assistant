import {
  createMiddleware,
  createStart,
  getGlobalStartContext,
} from "@tanstack/react-start";
import { asValue, createContainer, InjectionMode } from "awilix";
import { pino } from "pino";
import pinoPretty from "pino-pretty";

import { getServerEnv } from "@/env";
import { createI18n } from "@/lib/lingui";
import { handleRequestLocaleCookies } from "@/lib/lingui.server";
import type { Cradle } from "@/server/cradle";
import { serviceRegistrations } from "@/server/services/registrations";

function getContainerFromEnv() {
  const container = createContainer<Cradle>({
    injectionMode: InjectionMode.PROXY,
    strict: true,
  });

  const env = getServerEnv();
  const logger = pino(
    { level: env.LOG_LEVEL ?? "info" },
    process.env["NODE_ENV"] === "development" ? pinoPretty() : undefined,
  );

  container.register({
    ...serviceRegistrations,
    logger: asValue(logger),
  });

  return container;
}

const container = getContainerFromEnv();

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
