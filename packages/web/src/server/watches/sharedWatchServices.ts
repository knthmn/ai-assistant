import type { Cradle } from "@/server/cradle";
import { WatchCheckService } from "@/server/services/WatchCheckService";
import { WatchDeliveryService } from "@/server/services/WatchDeliveryService";

type WatchServices = Pick<Cradle, "watchCheck" | "watchDelivery">;

declare global {
  var sharedWatchServices: Map<string, WatchServices> | undefined;
}

export function getSharedWatchServices(cradle: Cradle): WatchServices {
  const key = cradle.paths.appDatabaseFile;
  globalThis.sharedWatchServices ??= new Map();
  let services = globalThis.sharedWatchServices.get(key);
  if (services === undefined) {
    services = {
      watchCheck: new WatchCheckService(cradle),
      watchDelivery: new WatchDeliveryService(cradle),
    };
    globalThis.sharedWatchServices.set(key, services);
  }
  return services;
}
