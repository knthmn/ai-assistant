import { describe, expect, it, vi } from "vite-plus/test";

import { captureOAuthCallback } from "./-oauthCallback";

function capture(href: string) {
  const url = new URL(href);
  const replaceState = vi.fn();
  const result = captureOAuthCallback(
    { href, pathname: url.pathname, hash: url.hash },
    { replaceState },
  );
  return { result, replaceState };
}

describe("captureOAuthCallback", () => {
  it("captures a code once and immediately removes callback data from history", () => {
    const { result, replaceState } = capture(
      "https://assistant.example/oauth/callback?code=secret-code&state=secret-state#result",
    );

    expect(result).toEqual({
      kind: "complete",
      input: { code: "secret-code", state: "secret-state" },
      providerError: false,
    });
    expect(replaceState).toHaveBeenCalledWith(
      null,
      "",
      "/oauth/callback#result",
    );
  });

  it("captures a provider rejection without retaining its values in the URL", () => {
    const { result, replaceState } = capture(
      "https://assistant.example/oauth/callback?error=access_denied&error_description=private&state=state",
    );

    expect(result).toEqual({
      kind: "complete",
      input: { error: "access_denied", state: "state" },
      providerError: true,
    });
    expect(replaceState).toHaveBeenCalledWith(null, "", "/oauth/callback");
  });

  it("rejects missing, ambiguous, and oversized callback values after scrubbing", () => {
    const cases = [
      "?code=code",
      "?code=one&code=two&state=state",
      "?code=code&error=denied&state=state",
      "?code=code&state=",
      "?code=code&state=one&state=two",
      "?error=denied&error=again&code=code&state=state",
      `?code=${"x".repeat(16_385)}&state=state`,
    ];

    for (const search of cases) {
      const { result, replaceState } = capture(
        `https://assistant.example/oauth/callback${search}`,
      );
      expect(result).toEqual({ kind: "invalid" });
      expect(replaceState).toHaveBeenCalledWith(null, "", "/oauth/callback");
    }
  });
});
