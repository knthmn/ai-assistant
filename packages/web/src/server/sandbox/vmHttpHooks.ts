import type { HttpHooks } from "@earendil-works/gondolin";

import {
  type AppBlockOptions,
  createAppBlockingHooks,
} from "./appBlockHooks.ts";
import {
  createSecretHttpHooks,
  type SecretHookSdk,
  type SecretHookSource,
} from "./secretHooks.ts";

export function createVmHttpHooks(
  sdk: SecretHookSdk,
  secrets: SecretHookSource,
  options: AppBlockOptions,
): HttpHooks {
  return createAppBlockingHooks(
    createSecretHttpHooks(sdk, secrets, options.allowedInternalHosts),
    options,
  );
}
