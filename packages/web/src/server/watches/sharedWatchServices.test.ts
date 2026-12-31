import { createContainer, InjectionMode } from "awilix";
import { describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { useTestDependencies } from "@/server/testUtils";

describe("shared watch services", () => {
  const { getContainer } = useTestDependencies();

  it("gives the containers of one server the same checks and delivery", () => {
    const first = getContainer();
    const second = createContainer<Cradle>({
      injectionMode: InjectionMode.PROXY,
      strict: true,
    }).register(first.registrations);

    const a = first.cradle;
    const b = second.cradle;
    expect([
      a.watch === b.watch,
      a.watchCheck === b.watchCheck,
      a.watchDelivery === b.watchDelivery,
    ]).toEqual([false, true, true]);
  });
});
