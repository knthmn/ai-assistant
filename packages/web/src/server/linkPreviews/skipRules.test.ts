import { describe, expect, it } from "vite-plus/test";

import {
  looksRandom,
  normalizePreviewUrl,
  skipPreview,
} from "@/server/linkPreviews/skipRules";

const ORIGIN = "https://assistant.example.com";

function skipped(url: string): boolean {
  return skipPreview(new URL(url), ORIGIN);
}

describe("skipPreview", () => {
  it.each([
    "https://example.com/",
    "http://example.com/blog/how-to-cook-rice",
    "https://example.com/authors/jane",
    "https://example.com:443/default-port",
    "https://example.com/source?codec=h264",
    "https://example.com/watch?v=dQw4w9WgXcQ",
    "https://example.com/search?q=the-quick-brown-fox-jumps-over-the-lazy-dog",
    "https://github.com/org/repo/commit/0123456789abcdef0123456789abcdef01234567",
  ])("previews %s", (url) => {
    expect(skipped(url)).toBe(false);
  });

  it.each([
    "https://assistant.example.com/artifacts/report",
    "http://assistant.example.com:8080/",
    "https://user:secret@example.com/",
    "https://example.com/unsubscribe?list=news",
    "https://example.com/email/verify/abc",
    "https://example.com/account/confirm-email",
    "https://example.com/magic-link",
    "https://example.com/reset-password",
    "https://example.com/log-in",
    "https://example.com/oauth2/authorize?client_id=app",
    "https://example.com/teams/invite/abc",
    "https://example.com/welcome?access_token=abc",
    "https://example.com/welcome?resetToken=abc",
    "https://example.com/welcome?id=f3b9c2a1-7d4e-4b6a-9c8d-1e2f3a4b5c6d",
    "https://example.com/d?k=Zx81kLq0vB7mN2pR5tW9yC4hJ6sD3fG1",
    "https://example.com/orders/12/cancel",
    "https://example.com/invites/accept",
    "https://example.com/vouchers/redeem",
    "https://example.com/hooks/callback",
    "https://example.com/done?code=abc",
    "https://cdn.example.com/file?sig=abc",
    "http://example.com:6379/",
    "https://example.com:8443/",
  ])("skips %s", (url) => {
    expect(skipped(url)).toBe(true);
  });
});

describe("looksRandom", () => {
  it("finds long random tokens but not long words", () => {
    expect(looksRandom("Zx81kLq0vB7mN2pR5tW9yC4hJ6sD3fG1")).toBe(true);
    expect(looksRandom("Zx81kLq0vB7mN2pR5tW9")).toBe(false);
    expect(looksRandom("the-quick-brown-fox-jumps-over-the-lazy-dog")).toBe(
      false,
    );
    expect(looksRandom("a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1")).toBe(false);
  });
});

describe("normalizePreviewUrl", () => {
  it("drops the fragment and normalizes the host", () => {
    expect(normalizePreviewUrl("https://Example.COM/a#part")).toBe(
      "https://example.com/a",
    );
    expect(normalizePreviewUrl("not a url")).toBeUndefined();
  });
});
