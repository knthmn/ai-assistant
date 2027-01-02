import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

import { VIEWER_PATH_PREFIX } from "@/definitions/browser.defn";
import { OAUTH_CALLBACK_PATH } from "@/definitions/oauth.defn";
import { getServerEnv } from "@/env";
import { UI_BUILD } from "@/lib/uiBuild";
import { VIEWER_CONTENT_SECURITY_POLICY } from "@/server/browser/viewerFiles";
import { createAppHostCheck, misdirectedRequest } from "@/server/net/appHost";

const isAppHost = createAppHostCheck(getServerEnv().ORIGIN);

export default createServerEntry({
  async fetch(request) {
    if (!isAppHost(request)) return misdirectedRequest();
    const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
    const response = await handler.fetch(request, { context: { nonce } });

    // Applied here instead of the request middleware, since h3 discards event headers on every non-2xx response.
    const headers = new Headers(response.headers);
    headers.set(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );
    headers.set("X-Content-Type-Options", "nosniff");
    const pathname = new URL(request.url).pathname;
    headers.set(
      "Referrer-Policy",
      pathname === OAUTH_CALLBACK_PATH
        ? "no-referrer"
        : "strict-origin-when-cross-origin",
    );
    headers.set(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=()",
    );
    if (!headers.has("Cache-Control") || pathname === OAUTH_CALLBACK_PATH) {
      headers.set("Cache-Control", "no-store");
    }
    if (pathname.startsWith(VIEWER_PATH_PREFIX)) {
      headers.set("Content-Security-Policy", VIEWER_CONTENT_SECURITY_POLICY);
    } else if (headers.get("Content-Type")?.startsWith("text/html")) {
      headers.set("X-UI-Build", UI_BUILD);
      headers.set(
        "Content-Security-Policy",
        [
          "object-src 'none'",
          `script-src 'nonce-${nonce}' 'strict-dynamic'`,
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self'",
          "worker-src 'self'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'none'",
          "upgrade-insecure-requests",
        ].join("; "),
      );
    }

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
});
