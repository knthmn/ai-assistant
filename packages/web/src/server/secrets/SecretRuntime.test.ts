import { err, ok } from "neverthrow";
import { describe, expect, it, vi } from "vite-plus/test";

import { SecretRuntime } from "./SecretRuntime";

describe("SecretRuntime", () => {
  const runtime = new SecretRuntime();
  runtime.publish([
    {
      key: "notion",
      mode: "inject",
      hosts: ["api.notion.com"],
      placeholder: "AIA_SECRET_1",
      value: "real-notion",
    },
    {
      key: "anki",
      mode: "reveal",
      hosts: [],
      placeholder: "AIA_SECRET_2",
      value: "real-anki",
    },
    {
      key: "empty",
      mode: "reveal",
      hosts: [],
      placeholder: "AIA_SECRET_3",
      value: undefined,
    },
  ]);

  it("gives inject bindings a placeholder and reveal bindings the value", async () => {
    expect(
      await runtime.prepare({
        NOTION_API_TOKEN: "notion",
        ANKI_PASSWORD: "anki",
      }),
    ).toEqual(
      ok({ NOTION_API_TOKEN: "AIA_SECRET_1", ANKI_PASSWORD: "real-anki" }),
    );
  });

  it("fails without a value or an unknown name", async () => {
    expect(await runtime.prepare({ A: "anki", B: "empty" })).toEqual(
      err({ type: "SECRET_UNSET", data: { key: "empty" } }),
    );
    expect(await runtime.prepare({ A: "missing" })).toEqual(
      err({ type: "SECRET_UNKNOWN", data: { key: "missing" } }),
    );
    expect(
      await runtime.prepare({
        A: { oauth: "oauth:missing/1", mode: "reveal" },
      }),
    ).toEqual(
      err({ type: "SECRET_UNKNOWN", data: { key: "oauth:missing/1" } }),
    );
  });

  it("notifies listeners and counts revisions", () => {
    const revision = runtime.revision;
    let calls = 0;
    const stop = runtime.onChange(() => {
      calls++;
    });

    runtime.publish(runtime.list());
    stop();
    runtime.publish(runtime.list());

    expect(calls).toBe(1);
    expect(runtime.revision).toBe(revision + 2);
  });

  it("publishes sources independently and retains old redactions", () => {
    const sourced = new SecretRuntime();
    sourced.publish([
      {
        key: "ordinary",
        mode: "reveal",
        hosts: [],
        placeholder: "AIA_SECRET_4",
        value: "ordinary-value",
      },
    ]);
    sourced.publish(
      [
        {
          key: "oauth:mail/1",
          mode: "inject",
          hosts: ["api.example.com"],
          placeholder: "AIA_SECRET_5",
          value: "first-access-token",
          oauth: { accountId: "account-1", allowReveal: false },
        },
      ],
      "oauth",
    );
    sourced.publish([], "secrets");
    sourced.publish(
      [
        {
          key: "oauth:mail/1",
          mode: "inject",
          hosts: ["api.example.com"],
          placeholder: "AIA_SECRET_5",
          value: "second-access-token",
          oauth: { accountId: "account-1", allowReveal: false },
        },
      ],
      "oauth",
    );

    expect(sourced.list()).toMatchObject([
      { key: "oauth:mail/1", value: "second-access-token" },
    ]);
    expect(sourced.redactions()).toEqual(
      new Map([
        ["ordinary-value", "ordinary"],
        ["first-access-token", "oauth:mail/1"],
        ["second-access-token", "oauth:mail/1"],
      ]),
    );
  });

  it("prepares OAuth inject bindings without resolving and reveal bindings with the current value", async () => {
    const sourced = new SecretRuntime();
    const entry = {
      key: "oauth:mail/1",
      mode: "inject" as const,
      hosts: ["api.example.com"],
      placeholder: "AIA_SECRET_5",
      value: "first-access-token",
      oauth: { accountId: "account-1", allowReveal: true },
    };
    sourced.publish([entry], "oauth");
    const resolver = vi.fn((_ref: string, reveal: boolean) => {
      if (reveal) {
        sourced.publish([{ ...entry, value: "fresh-access-token" }], "oauth");
      }
      return Promise.resolve(ok(undefined));
    });
    sourced.setOAuthResolver(resolver);

    await expect(sourced.prepare({ TOKEN: "oauth:mail/1" })).resolves.toEqual(
      ok({ TOKEN: "AIA_SECRET_5" }),
    );
    expect(resolver).not.toHaveBeenCalled();

    await expect(
      sourced.prepare({
        TOKEN: { oauth: "oauth:mail/1", mode: "reveal" },
      }),
    ).resolves.toEqual(ok({ TOKEN: "fresh-access-token" }));
    expect(resolver).toHaveBeenCalledWith("oauth:mail/1", true);
  });

  it("does not prepare an old key retired during an OAuth refresh", async () => {
    const sourced = new SecretRuntime();
    const original = {
      key: "original",
      mode: "reveal" as const,
      hosts: [],
      placeholder: "AIA_SECRET_1",
      value: "example-value",
    };
    sourced.publish([original]);
    sourced.publish(
      [
        {
          ...original,
          key: "oauth:mail/1",
          mode: "inject",
          placeholder: "AIA_SECRET_2",
          oauth: { accountId: "test", allowReveal: true },
        },
      ],
      "oauth",
    );
    sourced.setOAuthResolver(() => {
      sourced.publish([{ ...original, key: "renamed" }]);
      return Promise.resolve(ok(undefined));
    });
    expect(
      await sourced.prepare({
        API: "original",
        MAIL: { oauth: "oauth:mail/1", mode: "reveal" },
      }),
    ).toEqual(err({ type: "SECRET_UNKNOWN", data: { key: "original" } }));
  });

  it("rejects reconnect and unapproved reveal before invoking the resolver", async () => {
    const sourced = new SecretRuntime();
    const resolver = vi.fn(() => Promise.resolve(ok(undefined)));
    sourced.setOAuthResolver(resolver);
    sourced.publish(
      [
        {
          key: "oauth:mail/1",
          mode: "inject",
          hosts: ["api.example.com"],
          placeholder: "AIA_SECRET_5",
          value: "access-token",
          oauth: { accountId: "account-1", allowReveal: false },
        },
        {
          key: "oauth:mail/2",
          mode: "inject",
          hosts: ["api.example.com"],
          placeholder: "AIA_SECRET_6",
          value: undefined,
          oauth: { accountId: "account-2", allowReveal: true },
        },
      ],
      "oauth",
    );

    expect(
      await sourced.prepare({
        TOKEN: { oauth: "oauth:mail/1", mode: "reveal" },
      }),
    ).toMatchObject({ error: { type: "OAUTH_REVEAL_DENIED" } });
    expect(await sourced.prepare({ TOKEN: "oauth:mail/2" })).toMatchObject({
      error: { type: "OAUTH_RECONNECT" },
    });
    expect(resolver).not.toHaveBeenCalled();
  });

  it("fails when an earlier reveal binding changed while a later one resolved", async () => {
    const sourced = new SecretRuntime();
    const entry = (key: string, placeholder: string, accountId: string) => ({
      key,
      mode: "inject" as const,
      hosts: ["api.example.com"],
      placeholder,
      value: `${accountId}-token`,
      oauth: { accountId, allowReveal: true },
    });
    const first = entry("oauth:mail/1", "AIA_SECRET_5", "account-1");
    const second = entry("oauth:other/1", "AIA_SECRET_6", "account-2");
    sourced.publish([first, second], "oauth");
    sourced.setOAuthResolver((ref) => {
      if (ref === "oauth:other/1") {
        sourced.publish(
          [{ ...first, oauth: { ...first.oauth, allowReveal: false } }, second],
          "oauth",
        );
      }
      return Promise.resolve(ok(undefined));
    });

    expect(
      await sourced.prepare({
        A: { oauth: "oauth:mail/1", mode: "reveal" },
        B: { oauth: "oauth:other/1", mode: "reveal" },
      }),
    ).toMatchObject({ error: { type: "OAUTH_REVEAL_DENIED" } });

    sourced.publish([first, second], "oauth");
    sourced.setOAuthResolver((ref) => {
      if (ref === "oauth:other/1") {
        sourced.publish(
          [{ ...first, value: "rotated-token" }, second],
          "oauth",
        );
      }
      return Promise.resolve(ok(undefined));
    });
    expect(
      await sourced.prepare({
        A: { oauth: "oauth:mail/1", mode: "reveal" },
        B: { oauth: "oauth:other/1", mode: "reveal" },
      }),
    ).toMatchObject({ error: { type: "OAUTH_CHANGED" } });

    sourced.publish([first, second], "oauth");
    sourced.setOAuthResolver((ref) => {
      if (ref === "oauth:other/1") {
        sourced.publish([{ ...first, value: undefined }, second], "oauth");
      }
      return Promise.resolve(ok(undefined));
    });
    expect(
      await sourced.prepare({
        A: { oauth: "oauth:mail/1", mode: "reveal" },
        B: { oauth: "oauth:other/1", mode: "reveal" },
      }),
    ).toMatchObject({ error: { type: "OAUTH_RECONNECT" } });
  });
});
