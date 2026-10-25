import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { chooseOption, ComponentTestingProvider } from "@/components/testUtils";
import type {
  ModelLoginEvent,
  ModelProviderDto,
  ModelSettingsDto,
  ProviderDraft,
  SetModelsInput,
} from "@/definitions/models.defn";

import { ModelSettingsSection } from "./ModelSettingsSection";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  setModels: vi.fn(),
  saveProvider: vi.fn(),
  testProvider: vi.fn(),
  removeProvider: vi.fn(),
  login: vi.fn(),
  answerLogin: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({ client: { models: mocks } }));

function provider(
  id: ModelProviderDto["id"],
  name: string,
  status: ModelProviderDto["status"] = "none",
): ModelProviderDto {
  return {
    id,
    name,
    acceptsApiKey: id !== "openai-codex" && id !== "claude-code",
    signIn:
      id === "openai" || id === "openai-codex" || id === "claude-code"
        ? id
        : null,
    status,
    models: [
      {
        id: `${id}-small`,
        name: `${name} Small`,
        thinkingLevels: ["off", "low", "medium"],
      },
      {
        id: `${id}-large`,
        name: `${name} Large`,
        thinkingLevels: ["low", "high"],
      },
    ],
  };
}

function settingsOf(
  statuses: Partial<
    Record<ModelProviderDto["id"], ModelProviderDto["status"]>
  > = {},
  change: Partial<ModelSettingsDto> = {},
): ModelSettingsDto {
  return {
    primary: null,
    fallback: null,
    ready: false,
    fallbackActive: null,
    providers: [
      provider("claude-code", "Claude (Claude Code)", statuses["claude-code"]),
      provider("anthropic", "Anthropic", statuses.anthropic),
      provider("openai", "OpenAI", statuses.openai),
      provider(
        "openai-codex",
        "OpenAI Codex (legacy)",
        statuses["openai-codex"],
      ),
      provider("openrouter", "OpenRouter", statuses.openrouter),
    ],
    options: {
      openrouter: { region: "global", zdr: true, denyDataCollection: true },
      anthropic: { inferenceGeo: "global" },
      openai: { region: "global" },
    },
    claudeCode: { found: true, version: "2.1.309" },
    ...change,
  };
}

function channel() {
  const queue: ModelLoginEvent[] = [];
  let wake: (() => void) | undefined;
  async function* events(signal: AbortSignal) {
    while (!signal.aborted) {
      const next = queue.shift();
      if (next !== undefined) {
        yield next;
        if (next.type === "done" || next.type === "failed") return;
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
        signal.addEventListener("abort", () => {
          resolve();
        });
      });
    }
  }
  return {
    events,
    push(event: ModelLoginEvent) {
      queue.push(event);
      wake?.();
    },
  };
}

function renderSection() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<ModelSettingsSection />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ComponentTestingProvider>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </ComponentTestingProvider>
    ),
  });
}

async function pickOption(name: RegExp | string) {
  const option = await screen.findByRole("option", { name });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
}

async function chooseProvider(label: string, name: RegExp | string) {
  fireEvent.click(screen.getByRole("combobox", { name: label }));
  await pickOption(name);
}

describe("ModelSettingsSection", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
  });

  it("starts with no providers and no model choice", async () => {
    mocks.get.mockResolvedValue(settingsOf());
    renderSection();

    expect(await screen.findByText("No providers yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Add a provider to choose its models."),
    ).toBeInTheDocument();
  });

  it("adds a provider with a tested API key and privacy options", async () => {
    mocks.get.mockResolvedValue(settingsOf());
    mocks.testProvider.mockResolvedValue({
      ok: true,
      model: "Anthropic Small",
      durationMs: 1234,
    });
    mocks.saveProvider.mockResolvedValue(settingsOf({ anthropic: "apiKey" }));
    renderSection();

    fireEvent.click(
      await screen.findByRole("button", { name: "Add provider" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Add provider" });
    await chooseProvider("Provider", "Anthropic");
    fireEvent.change(within(dialog).getByLabelText("Anthropic API key"), {
      target: { value: " sk-ant-test " },
    });
    await chooseOption("Inference region", "United States");
    fireEvent.click(within(dialog).getByRole("button", { name: "Test" }));

    const draft: ProviderDraft = {
      provider: "anthropic",
      key: "sk-ant-test",
      options: { inferenceGeo: "us" },
    };
    expect(
      await within(dialog).findByText(
        "The test worked: Anthropic Small answered in 1.2 s.",
      ),
    ).toBeInTheDocument();
    expect(mocks.testProvider).toHaveBeenCalledWith(draft);

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add provider" }),
    );
    await waitFor(() => {
      expect(mocks.saveProvider).toHaveBeenCalledWith(draft);
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      screen.getByRole("button", { name: "Edit Anthropic" }),
    ).toBeInTheDocument();
    expect(screen.getByText("API key")).toBeInTheDocument();
  });

  it("edits and deletes a provider from its bar", async () => {
    mocks.get.mockResolvedValue(settingsOf({ openrouter: "apiKey" }));
    mocks.saveProvider.mockResolvedValue(settingsOf({ openrouter: "apiKey" }));
    mocks.removeProvider.mockResolvedValue(settingsOf());
    mocks.testProvider.mockResolvedValue({
      ok: false,
      model: "OpenRouter Small",
      message: "No endpoints found",
    });
    renderSection();

    expect(
      await screen.findByText(
        "API key · Zero data retention · No data collection",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit OpenRouter" }));
    let dialog = await screen.findByRole("dialog", { name: "OpenRouter" });
    expect(
      within(dialog).queryByRole("combobox", { name: "Provider" }),
    ).toBeNull();
    expect(
      within(dialog).getByRole("checkbox", {
        name: "Zero data retention only",
      }),
    ).toBeChecked();
    fireEvent.click(
      within(dialog).getByRole("checkbox", {
        name: "Zero data retention only",
      }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Test" }));
    expect(
      await within(dialog).findByText(
        "The test with OpenRouter Small failed: No endpoints found",
      ),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mocks.saveProvider).toHaveBeenCalledWith({
        provider: "openrouter",
        options: { region: "global", zdr: false, denyDataCollection: true },
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit OpenRouter" }));
    dialog = await screen.findByRole("dialog", { name: "OpenRouter" });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete provider" }),
    );
    fireEvent.click(
      within(
        await screen.findByRole("alertdialog", { name: "Delete OpenRouter?" }),
      ).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => {
      expect(mocks.removeProvider).toHaveBeenCalledWith({
        provider: "openrouter",
      });
    });
    expect(await screen.findByText("No providers yet.")).toBeInTheDocument();
  });

  it("saves a primary and a fallback model", async () => {
    mocks.get.mockResolvedValue(
      settingsOf({ anthropic: "apiKey", openrouter: "apiKey" }),
    );
    mocks.setModels.mockImplementation((input: SetModelsInput) =>
      Promise.resolve(
        settingsOf(
          { anthropic: "apiKey", openrouter: "apiKey" },
          { ...input, ready: true },
        ),
      ),
    );
    renderSection();

    const [primary, fallback] = await screen.findAllByRole("group", {
      name: /Primary|Fallback/,
    });
    if (primary === undefined || fallback === undefined) throw new Error();
    fireEvent.click(
      within(primary).getByRole("combobox", { name: "Provider" }),
    );
    await pickOption("Anthropic");
    fireEvent.click(
      within(primary).getByRole("button", { name: "Show models" }),
    );
    fireEvent.click(
      await screen.findByRole("option", { name: /Anthropic Large/ }),
    );
    expect(
      within(primary).getByRole("combobox", { name: "Thinking level" }),
    ).toHaveTextContent("Low");

    fireEvent.click(
      within(fallback).getByRole("combobox", { name: "Provider" }),
    );
    await pickOption("OpenRouter");
    fireEvent.click(
      within(fallback).getByRole("button", { name: "Show models" }),
    );
    fireEvent.click(
      await screen.findByRole("option", { name: /OpenRouter Small/ }),
    );
    expect(
      within(fallback).getByRole("combobox", { name: "Thinking level" }),
    ).toHaveTextContent("Medium");

    fireEvent.click(screen.getByRole("button", { name: "Save models" }));
    await waitFor(() => {
      expect(mocks.setModels).toHaveBeenCalledWith({
        primary: {
          provider: "anthropic",
          modelId: "anthropic-large",
          thinkingLevel: "low",
        },
        fallback: {
          provider: "openrouter",
          modelId: "openrouter-small",
          thinkingLevel: "medium",
        },
      });
    });
    expect(await screen.findByText("Models saved.")).toBeInTheDocument();
  });

  it("shows when the fallback model is in use", async () => {
    mocks.get.mockResolvedValue(
      settingsOf(
        { anthropic: "apiKey", openrouter: "apiKey" },
        {
          primary: {
            provider: "anthropic",
            modelId: "anthropic-small",
            thinkingLevel: "off",
          },
          fallback: {
            provider: "openrouter",
            modelId: "openrouter-small",
            thinkingLevel: "off",
          },
          ready: true,
          fallbackActive: {
            until: "2026-10-23T09:10:00.000Z",
            error: "429 rate limited",
          },
        },
      ),
    );
    renderSection();

    expect(
      await screen.findByText(/The primary model failed \(429 rate limited\)/),
    ).toBeInTheDocument();
  });

  it("warns when the primary provider is not set up", async () => {
    mocks.get.mockResolvedValue(
      settingsOf(
        { openrouter: "apiKey" },
        {
          primary: {
            provider: "anthropic",
            modelId: "anthropic-small",
            thinkingLevel: "off",
          },
        },
      ),
    );
    renderSection();

    expect(
      await screen.findByText(
        "The provider of the primary model is not set up. Add it under Model providers.",
      ),
    ).toBeInTheDocument();
  });

  it("signs in with ChatGPT inside the add dialog", async () => {
    const flow = channel();
    mocks.get.mockResolvedValue(settingsOf());
    mocks.login.mockImplementation(
      (_input: unknown, options: { signal: AbortSignal }) =>
        Promise.resolve(flow.events(options.signal)),
    );
    mocks.answerLogin.mockResolvedValue(undefined);
    renderSection();

    fireEvent.click(
      await screen.findByRole("button", { name: "Add provider" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Add provider" });
    await chooseProvider("Provider", "OpenAI");
    expect(
      within(dialog).getByRole("radio", { name: "ChatGPT plan" }),
    ).toBeChecked();
    expect(within(dialog).queryByLabelText("Data residency region")).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Add provider" }),
    ).toBeDisabled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Continue with ChatGPT" }),
    );

    flow.push({ type: "started", flowId: "flow-1" });
    flow.push({ type: "authUrl", url: "https://auth.openai.com/authorize" });
    flow.push({ type: "codeRequested" });
    expect(
      await within(dialog).findByRole("link", {
        name: /Open the ChatGPT sign-in page/,
      }),
    ).toHaveAttribute("href", "https://auth.openai.com/authorize");
    fireEvent.change(
      within(dialog).getByLabelText("Paste the final redirect URL"),
      { target: { value: "http://127.0.0.1:1455/auth/callback?code=abc" } },
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Finish sign-in" }),
    );
    await waitFor(() => {
      expect(mocks.answerLogin).toHaveBeenCalledWith({
        flowId: "flow-1",
        value: "http://127.0.0.1:1455/auth/callback?code=abc",
      });
    });

    mocks.get.mockResolvedValue(settingsOf({ openai: "chatgpt" }));
    flow.push({ type: "done" });
    expect(await within(dialog).findByText("Signed in.")).toBeInTheDocument();
    await waitFor(() => {
      expect(
        within(dialog).getByRole("button", { name: "Add provider" }),
      ).toBeEnabled();
    });
  });

  it("signs in to Claude with a pasted code", async () => {
    const flow = channel();
    mocks.get.mockResolvedValue(settingsOf());
    mocks.login.mockImplementation(
      (_input: unknown, options: { signal: AbortSignal }) =>
        Promise.resolve(flow.events(options.signal)),
    );
    mocks.answerLogin.mockResolvedValue(undefined);
    renderSection();

    fireEvent.click(
      await screen.findByRole("button", { name: "Add provider" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Add provider" });
    await chooseProvider("Provider", "Claude (Claude Code)");
    expect(within(dialog).queryByLabelText(/API key/)).toBeNull();
    expect(within(dialog).queryByRole("note")).toBeNull();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Sign in to Claude" }),
    );

    flow.push({ type: "started", flowId: "flow-3" });
    flow.push({ type: "authUrl", url: "https://claude.ai/oauth/authorize" });
    flow.push({ type: "codeRequested" });
    expect(
      await within(dialog).findByRole("link", {
        name: /Open the Claude sign-in page/,
      }),
    ).toHaveAttribute("href", "https://claude.ai/oauth/authorize");
    fireEvent.change(within(dialog).getByLabelText("Paste the code"), {
      target: { value: "code#state" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Finish sign-in" }),
    );
    await waitFor(() => {
      expect(mocks.answerLogin).toHaveBeenCalledWith({
        flowId: "flow-3",
        value: "code#state",
      });
    });
    expect(mocks.login).toHaveBeenCalledWith(
      { provider: "claude-code", method: "copyCode" },
      expect.anything(),
    );
  });

  it("warns when Claude Code is not installed", async () => {
    mocks.get.mockResolvedValue(
      settingsOf({}, { claudeCode: { found: false, version: null } }),
    );
    renderSection();

    fireEvent.click(
      await screen.findByRole("button", { name: "Add provider" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Add provider" });
    await chooseProvider("Provider", "Claude (Claude Code)");

    expect(within(dialog).getByRole("note")).toHaveTextContent(
      "Claude Code is not installed on the server",
    );
  });

  it("shows the device code for the legacy Codex login", async () => {
    const flow = channel();
    mocks.get.mockResolvedValue(settingsOf());
    let signal: AbortSignal | undefined;
    mocks.login.mockImplementation(
      (_input: unknown, options: { signal: AbortSignal }) => {
        signal = options.signal;
        return Promise.resolve(flow.events(options.signal));
      },
    );
    renderSection();

    fireEvent.click(
      await screen.findByRole("button", { name: "Add provider" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Add provider" });
    await chooseProvider("Provider", "OpenAI Codex (legacy)");
    expect(within(dialog).queryByLabelText(/API key/)).toBeNull();
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Sign in with a device code",
      }),
    );
    flow.push({ type: "started", flowId: "flow-2" });
    flow.push({
      type: "deviceCode",
      userCode: "ABCD-1234",
      verificationUri: "https://auth.openai.com/codex/device",
    });

    expect(await within(dialog).findByText("ABCD-1234")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(signal?.aborted).toBe(true);
    });
    expect(mocks.login).toHaveBeenCalledWith(
      { provider: "openai-codex", method: "deviceCode" },
      expect.anything(),
    );
  });
});
