import { asClass, type NameAndRegistrationPair } from "awilix";

import type { Cradle } from "@/server/cradle";
import { MessageService } from "@/server/services/MessageService";

export const serviceRegistrations: NameAndRegistrationPair<Cradle> = {
  message: asClass(MessageService).singleton(),
};
