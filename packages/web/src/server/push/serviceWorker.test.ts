// @vitest-environment node

import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

import { beforeAll, describe, expect, it, vi } from "vite-plus/test";

const handlers = new Map<string, (event: unknown) => void>();
const showNotification = vi.fn(() => Promise.resolve());

beforeAll(async () => {
  const source = await readFile(
    new URL("../../../public/sw.js", import.meta.url),
    "utf8",
  );
  const scope = {
    registration: { showNotification },
    clients: {
      matchAll: () => Promise.resolve([]),
      openWindow: () => Promise.resolve(),
    },
    addEventListener: (name: string, handler: (event: unknown) => void) => {
      handlers.set(name, handler);
    },
  };
  runInNewContext(source, { self: scope, URL });
});

describe("service worker push notifications", () => {
  it.each([true, false])("passes silent=%s to the browser", async (silent) => {
    showNotification.mockClear();
    let shown: Promise<unknown> | undefined;
    const handler = handlers.get("push");
    if (handler === undefined) throw new Error("push handler not registered");

    handler({
      data: {
        json: () => ({
          title: "AI Assistant",
          body: "Update",
          tag: "message-id",
          url: "/?message=message-id",
          silent,
        }),
      },
      waitUntil: (value: Promise<unknown>) => {
        shown = value;
      },
    });
    await shown;

    expect(showNotification).toHaveBeenCalledWith(
      "AI Assistant",
      expect.objectContaining({ silent }),
    );
  });
});
