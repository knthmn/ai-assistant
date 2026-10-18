import type { AwilixContainer } from "awilix";
import { asValue, createContainer, InjectionMode } from "awilix";
import { pino } from "pino";
import pinoPretty from "pino-pretty";
import { beforeAll } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { serviceRegistrations } from "@/server/services/registrations";

export function useTestDependencies() {
  let container: AwilixContainer<Cradle>;

  beforeAll(() => {
    const logger = pino({ level: "debug" }, pinoPretty());

    container = createContainer<Cradle>({
      injectionMode: InjectionMode.PROXY,
      strict: true,
    });

    container.register({
      ...serviceRegistrations,
      logger: asValue(logger),
    });
  });

  function getContainer() {
    return container;
  }

  return { getContainer };
}
