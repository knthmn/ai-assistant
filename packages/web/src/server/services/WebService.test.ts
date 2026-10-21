import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { useTestDependencies } from "@/server/testUtils";
import { WebError } from "@/server/web/errors";
import type { WebTransport } from "@/server/web/transport";

describe("WebService", () => {
  const search = vi.fn<WebTransport["search"]>();
  const fetchPage = vi.fn<WebTransport["fetch"]>();

  const { getContainer } = useTestDependencies({
    webTransport: { search, fetch: fetchPage },
  });

  afterEach(() => {
    search.mockReset();
    fetchPage.mockReset();
  });

  it("reads changed provider and credentials on each search", async () => {
    const { web, webSettings } = getContainer().cradle;
    search.mockResolvedValue({ provider: "exa", results: [] });
    webSettings.update({ provider: "exa", removeKey: true });
    expect((await web.search({ query: "first" })).isOk()).toBe(true);
    expect(search).toHaveBeenLastCalledWith(
      { query: "first" },
      { provider: "exa" },
      undefined,
    );
    webSettings.update({ provider: "brave", apiKey: "private-brave-key" });
    await web.search({ query: "second" });
    expect(search).toHaveBeenLastCalledWith(
      { query: "second" },
      { provider: "brave", apiKey: "private-brave-key" },
      undefined,
    );
  });

  it("fetches text without requiring search credentials or a VM", async () => {
    const { web, webSettings } = getContainer().cradle;
    webSettings.update({ provider: "brave", removeKey: true });
    fetchPage.mockResolvedValue({
      url: "https://example.com/final",
      body: new TextEncoder().encode(' {\n  "hello": true\n}\n'),
      contentType: "application/json",
      inputTruncated: false,
    });
    const result = await web.fetch("https://example.com");
    expect(result._unsafeUnwrap()).toEqual({
      url: "https://example.com/final",
      requestedUrl: "https://example.com",
      title: undefined,
      contentType: "application/json",
      content: ' {\n  "hello": true\n}\n',
      truncated: false,
    });
    expect(search).not.toHaveBeenCalled();
  });

  it("maps expected errors and hides unexpected errors", async () => {
    const { web } = getContainer().cradle;
    search.mockRejectedValue(
      new WebError("RATE_LIMITED", "Search rate limit reached."),
    );
    expect((await web.search({ query: "news" }))._unsafeUnwrapErr()).toEqual({
      type: "RATE_LIMITED",
      data: { message: "Search rate limit reached." },
    });
    fetchPage.mockRejectedValue(new Error("secret key and host data"));
    const result = await web.fetch("https://example.com");
    expect(result._unsafeUnwrapErr()).toEqual({
      type: "UPSTREAM_FAILED",
      data: { message: "The web request failed. Try again later." },
    });
  });

  it("keeps caller cancellation separate from a tool error", async () => {
    const controller = new AbortController();
    controller.abort(new Error("stop now"));
    const { web } = getContainer().cradle;
    await expect(
      web.search({ query: "news" }, controller.signal),
    ).rejects.toThrow("stop now");
    await expect(
      web.fetch("https://example.com", controller.signal),
    ).rejects.toThrow("stop now");
    expect(search).not.toHaveBeenCalled();
    expect(fetchPage).not.toHaveBeenCalled();
  });
});
