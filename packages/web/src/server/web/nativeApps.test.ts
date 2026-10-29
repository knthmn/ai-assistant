// @vitest-environment node

import { describe, expect, it } from "vite-plus/test";

import { assetLinksResponse, nativeAppOrigins } from "@/server/web/nativeApps";

const fingerprint = Array(32).fill("A1").join(":");
const nativeApps = {
  android: [
    {
      packageName: "app.example.assistant",
      sha256CertFingerprints: [fingerprint],
    },
  ],
};

describe("assetLinksResponse", () => {
  it("is 404 without configured apps", () => {
    expect(assetLinksResponse({ android: [] }).status).toBe(404);
  });

  it("links the configured apps for URLs and sign-in credentials", async () => {
    const response = assetLinksResponse(nativeApps);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    await expect(response.json()).resolves.toEqual([
      {
        relation: [
          "delegate_permission/common.handle_all_urls",
          "delegate_permission/common.get_login_creds",
        ],
        target: {
          namespace: "android_app",
          package_name: "app.example.assistant",
          sha256_cert_fingerprints: [fingerprint],
        },
      },
    ]);
  });
});

describe("nativeAppOrigins", () => {
  it("gives the APK key hash origin of each fingerprint", () => {
    expect(nativeAppOrigins(nativeApps)).toEqual([
      `android:apk-key-hash:${Buffer.alloc(32, 0xa1).toString("base64url")}`,
    ]);
    expect(nativeAppOrigins({ android: [] })).toEqual([]);
  });
});
