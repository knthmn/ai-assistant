import type {
  AuthInteraction,
  Credential,
  LoginOptions,
  Models,
} from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ModelLoginEvent } from "@/definitions/models.defn";
import { ModelLoginFlows } from "@/server/models/ModelLoginFlows";
import type { ModelSettings } from "@/server/models/ModelSettingsStore";

const credential: Credential = {
  type: "oauth",
  access: "access",
  refresh: "refresh",
  expires: 0,
};

type Login = (
  interaction: AuthInteraction,
  options: LoginOptions | undefined,
) => Promise<Credential>;

function setup(login: Login) {
  let settings: ModelSettings = {
    tiers: {},
    endpoints: [],
    providers: {
      openrouter: { region: "global", zdr: true, denyDataCollection: true },
      anthropic: { inferenceGeo: "global" },
      openai: { region: "eu" },
    },
  };
  const calls: { provider: string; options: LoginOptions | undefined }[] = [];
  const models: Pick<Models, "login"> = {
    login: (provider, _type, interaction, options) => {
      calls.push({ provider, options });
      return login(interaction, options);
    },
  };
  const flows = new ModelLoginFlows({
    models,
    settings: {
      hostId: () => "3b1f6a52-5a4e-4b8e-9d6f-0f1e2d3c4b5a",
      update: (change) => {
        settings = change(settings);
        return settings;
      },
    },
  });
  return { flows, calls, settings: () => settings };
}

async function collect(
  events: AsyncGenerator<ModelLoginEvent>,
  onEvent: (event: ModelLoginEvent) => void = () => undefined,
) {
  const seen: ModelLoginEvent[] = [];
  for await (const event of events) {
    seen.push(event);
    onEvent(event);
  }
  return seen;
}

describe("ModelLoginFlows", () => {
  it("relays the sign-in URL and the pasted redirect URL", async () => {
    const pasted: string[] = [];
    const { flows, calls, settings } = setup(async (interaction, options) => {
      expect(options?.getDeviceId?.()).toBe(
        "3b1f6a52-5a4e-4b8e-9d6f-0f1e2d3c4b5a",
      );
      interaction.notify({ type: "auth_url", url: "https://auth.example" });
      pasted.push(
        await interaction.prompt({ type: "manual_code", message: "Paste" }),
      );
      interaction.notify({ type: "progress", message: "Exchanging" });
      return credential;
    });
    let flowId = "";

    const events = await collect(
      flows.run("openai", "browser", undefined),
      (event) => {
        if (event.type === "started") flowId = event.flowId;
        if (event.type === "codeRequested") {
          expect(flows.answer("other", "x")).toBe(false);
          expect(flows.answer(flowId, "http://127.0.0.1:1455/cb?code=1")).toBe(
            true,
          );
        }
      },
    );

    expect(events).toEqual([
      { type: "started", flowId },
      { type: "authUrl", url: "https://auth.example" },
      { type: "codeRequested" },
      { type: "progress" },
      { type: "done" },
    ]);
    expect(pasted).toEqual(["http://127.0.0.1:1455/cb?code=1"]);
    expect(calls).toMatchObject([
      { provider: "openai", options: { agentName: "AI Assistant" } },
    ]);
    expect(settings().providers.openai.region).toBe("global");
  });

  it("chooses the device code login and shows the code", async () => {
    const { flows, settings } = setup(async (interaction) => {
      const method = await interaction.prompt({
        type: "select",
        message: "Method",
        options: [
          { id: "browser", label: "Browser" },
          { id: "device_code", label: "Device code" },
        ],
      });
      expect(method).toBe("device_code");
      interaction.notify({
        type: "device_code",
        userCode: "ABCD-1234",
        verificationUri: "https://auth.example/device",
      });
      return credential;
    });

    const events = await collect(
      flows.run("openai-codex", "deviceCode", undefined),
    );

    expect(events.slice(1)).toEqual([
      {
        type: "deviceCode",
        userCode: "ABCD-1234",
        verificationUri: "https://auth.example/device",
      },
      { type: "done" },
    ]);
    expect(settings().providers.openai.region).toBe("eu");
  });

  it("chooses the copy code login for Claude and relays the pasted code", async () => {
    const { flows, calls } = setup(async (interaction) => {
      const method = await interaction.prompt({
        type: "select",
        message: "Method",
        options: [
          { id: "browser", label: "Browser" },
          { id: "copy_code", label: "Copy code" },
        ],
      });
      expect(method).toBe("copy_code");
      interaction.notify({
        type: "auth_url",
        url: "https://claude.ai/oauth/authorize",
      });
      const code = await interaction.prompt({
        type: "manual_code",
        message: "Paste the code",
      });
      expect(code).toBe("code#state");
      return credential;
    });

    let flowId = "";

    const events = await collect(
      flows.run("claude-code", "copyCode", undefined),
      (event) => {
        if (event.type === "started") flowId = event.flowId;
        if (event.type === "codeRequested") flows.answer(flowId, "code#state");
      },
    );

    expect(events.slice(1)).toEqual([
      { type: "authUrl", url: "https://claude.ai/oauth/authorize" },
      { type: "codeRequested" },
      { type: "done" },
    ]);
    expect(calls[0]?.provider).toBe("claude-code");
  });

  it("chooses the browser login and waits for the pasted redirect", async () => {
    let flowId = "";
    const { flows } = setup(async (interaction) => {
      const method = await interaction.prompt({
        type: "select",
        message: "Method",
        options: [
          { id: "browser", label: "Browser" },
          { id: "device_code", label: "Device code" },
        ],
      });
      expect(method).toBe("browser");
      interaction.notify({ type: "auth_url", url: "https://auth.example/a" });
      const pasted = await interaction.prompt({
        type: "manual_code",
        message: "Paste",
      });
      expect(pasted).toBe("http://localhost:1455/auth/callback?code=1");
      return credential;
    });

    const events = await collect(
      flows.run("openai-codex", "browser", undefined),
      (event) => {
        if (event.type === "started") flowId = event.flowId;
        if (event.type === "codeRequested") {
          flows.answer(flowId, "http://localhost:1455/auth/callback?code=1");
        }
      },
    );

    expect(events.slice(1)).toEqual([
      { type: "authUrl", url: "https://auth.example/a" },
      { type: "codeRequested" },
      { type: "done" },
    ]);
  });

  it("reports a failed sign-in", async () => {
    const { flows } = setup(() => Promise.reject(new Error("State mismatch")));

    const events = await collect(flows.run("openai", "browser", undefined));

    expect(events.at(-1)).toEqual({
      type: "failed",
      message: "State mismatch",
    });
  });

  it("cancels the sign-in when the stream closes", async () => {
    const aborted = vi.fn();
    const { flows } = setup((interaction) => {
      interaction.signal?.addEventListener("abort", aborted);
      interaction.notify({ type: "auth_url", url: "https://auth.example" });
      return new Promise(() => undefined);
    });

    const events = flows.run("openai", "browser", undefined);
    await events.next();
    await events.next();
    await events.return(undefined);

    expect(aborted).toHaveBeenCalledOnce();
  });

  it("cancels the previous sign-in when a new one starts", async () => {
    const signals: AbortSignal[] = [];
    const { flows } = setup((interaction) => {
      if (interaction.signal !== undefined) signals.push(interaction.signal);
      return new Promise((_resolve, reject) => {
        interaction.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    });

    const first = flows.run("openai", "browser", undefined);
    const started = await first.next();
    const second = flows.run("openai-codex", "deviceCode", undefined);
    await second.next();

    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
    expect(
      flows.answer(
        (started.value as { flowId: string }).flowId,
        "http://127.0.0.1",
      ),
    ).toBe(false);
    await expect(first.next()).resolves.toMatchObject({
      value: { type: "failed" },
    });
    await second.return(undefined);
  });
});
