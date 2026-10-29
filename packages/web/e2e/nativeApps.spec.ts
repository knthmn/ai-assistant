import test from "@playwright/test";

import { E2E_ANDROID_APP, SERVER_URL } from "./serverEnv";

const expect = test.expect;

test.describe("Native apps", () => {
  test("serves the Android asset links without a session", async ({
    playwright,
  }) => {
    const request = await playwright.request.newContext({
      baseURL: SERVER_URL,
    });
    const response = await request.get("/.well-known/assetlinks.json");

    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("application/json");
    expect(await response.json()).toEqual([
      expect.objectContaining({
        target: {
          namespace: "android_app",
          package_name: E2E_ANDROID_APP.packageName,
          sha256_cert_fingerprints: E2E_ANDROID_APP.sha256CertFingerprints,
        },
      }),
    ]);
    await request.dispose();
  });
});
