import test from "@playwright/test";

import { addVirtualAuthenticator, registerPasskey } from "./helpers/passkey";
import { AUTH_STATE_FILE } from "./serverEnv";

const expect = test.expect;

test("register a passkey", async ({ page }) => {
  await addVirtualAuthenticator(page);
  await registerPasskey(page);

  await expect(page).toHaveURL("/");
  await page.context().storageState({ path: AUTH_STATE_FILE });
});
