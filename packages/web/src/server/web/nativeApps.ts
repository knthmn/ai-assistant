import type { NativeAppsConfig } from "@/server/config";

const ASSET_LINK_RELATIONS = [
  "delegate_permission/common.handle_all_urls",
  "delegate_permission/common.get_login_creds",
];

export function assetLinksResponse(nativeApps: NativeAppsConfig): Response {
  if (nativeApps.android.length === 0) {
    return new Response("Not Found", { status: 404 });
  }
  return Response.json(
    nativeApps.android.map((app) => ({
      relation: ASSET_LINK_RELATIONS,
      target: {
        namespace: "android_app",
        package_name: app.packageName,
        sha256_cert_fingerprints: app.sha256CertFingerprints,
      },
    })),
    { headers: { "Cache-Control": "public, max-age=3600" } },
  );
}

export function nativeAppOrigins(nativeApps: NativeAppsConfig): string[] {
  return nativeApps.android.flatMap((app) =>
    app.sha256CertFingerprints.map(
      (fingerprint) =>
        `android:apk-key-hash:${Buffer.from(fingerprint.replaceAll(":", ""), "hex").toString("base64url")}`,
    ),
  );
}
