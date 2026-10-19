import { asClass, type NameAndRegistrationPair } from "awilix";

import type { Cradle } from "@/server/cradle";
import { AssistantService } from "@/server/services/AssistantService";
import { AuthService } from "@/server/services/AuthService";
import { MessageService } from "@/server/services/MessageService";

export const serviceRegistrations: NameAndRegistrationPair<Cradle> = {
  message: asClass(MessageService).singleton(),
  assistant: asClass(AssistantService).singleton(),
  auth: asClass(AuthService).singleton(),
};
