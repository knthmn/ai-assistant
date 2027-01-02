import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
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
  EndpointDraft,
  ModelLoginEvent,
  ModelProviderDto,
  ModelSettingsDto,
  ProviderDraft,
  SelectionStatusDto,
  TierSlotSetInput,
} from "@/definitions/models.defn";

import { ModelSettingsSection } from "./ModelSettingsSection";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  refreshCatalog: vi.fn(),
  setTierSlot: vi.fn(),
  saveProvider: vi.fn(),
  testProvider: vi.fn(),
  removeProvider: vi.fn(),
  saveEndpoint: vi.fn(),
  removeEndpoint: vi.fn(),
  testEndpoint: vi.fn(),
  listEndpointModels: vi.fn(),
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
    endpoint: null,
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
    catalog: {
      source: id === "claude-code" ? "claude" : "pi",
      checking: false,
      checkedAt: null,
      empty: false,
      added: { count: 0, names: [] },
      skipped: { count: 0, names: [] },
      incomplete: { count: 0, names: [] },
      failure: null,
    },
  };
}

function settingsOf(
  statuses: Partial<
    Record<ModelProviderDto["id"], ModelProviderDto["status"]>
  > = {},
  change: Partial<ModelSettingsDto> = {},
): ModelSettingsDto {
  const settings: ModelSettingsDto = {
    tiers: { assistant: null, small: null, medium: null, large: null },
    ready: false,
    fallbackActive: [],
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
    selections: [],
    catalogRefresh: { running: false, checked: 0, total: 0 },
    options: {
      openrouter: { region: "global", zdr: true, denyDataCollection: true },
      anthropic: { inferenceGeo: "global" },
      openai: { region: "global" },
    },
    claudeCode: { found: true, version: "2.1.309" },
    ...change,
  };
  return change.selections === undefined
    ? { ...settings, selections: selectionsOf(settings) }
    : settings;
}

function selectionsOf({
  tiers,
  providers,
}: ModelSettingsDto): SelectionStatusDto[] {
  return Object.values(tiers)
    .flatMap((slot) => [slot?.primary ?? null, slot?.fallback ?? null])
    .filter((selection) => selection !== null)
    .map((selection) => {
      const model = providers
        .find((item) => item.id === selection.provider)
        ?.models.find((item) => item.id === selection.modelId);
      return {
        selection,
        modelName: model?.name ?? selection.modelId,
        available: model !== undefined,
        issue: null,
      };
    });
}

const endpointProvider: ModelProviderDto = {
  id: "custom-abcdefgh",
  endpoint: {
    name: "Ollama",
    baseUrl: "http://10.0.0.5:11434/v1",
    models: [
      {
        id: "qwen3:32b",
        name: "Qwen3 32B",
        contextWindow: 32_768,
        maxTokens: 8192,
        images: false,
        reasoning: true,
      },
    ],
  },
  name: "Ollama",
  acceptsApiKey: true,
  signIn: null,
  status: "noKey",
  models: [
    {
      id: "qwen3:32b",
      name: "Qwen3 32B",
      thinkingLevels: ["off", "low", "medium", "high"],
    },
  ],
  catalog: null,
};

function withEndpoint(settings: ModelSettingsDto): ModelSettingsDto {
  const next = {
    ...settings,
    providers: [...settings.providers, endpointProvider],
  };
  return { ...next, selections: selectionsOf(next) };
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

  it("adds an OpenAI-compatible endpoint with models from its list", async () => {
    mocks.get.mockResolvedValue(settingsOf());
    mocks.listEndpointModels.mockResolvedValue({
      ok: true,
      ids: ["llama3.2", "qwen3:32b"],
    });
    mocks.testEndpoint.mockResolvedValue({
      ok: true,
      model: "Qwen3 32B",
      durationMs: 500,
    });
    mocks.saveEndpoint.mockResolvedValue(withEndpoint(settingsOf()));
    renderSection();

    fireEvent.click(
      await screen.findByRole("button", { name: "Add provider" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Add provider" });
    await chooseProvider("Provider", "OpenAI-compatible endpoint");
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Ollama" },
    });
    const url = within(dialog).getByLabelText("Base URL");
    fireEvent.change(url, { target: { value: "http://10.0.0.5/v1?x=1" } });
    expect(url).not.toHaveAttribute("aria-invalid");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add endpoint" }),
    );
    expect(url).toHaveAttribute("aria-invalid", "true");
    expect(url).toHaveFocus();
    expect(mocks.saveEndpoint).not.toHaveBeenCalled();
    fireEvent.change(url, { target: { value: "http://10.0.0.5:11434/v1/" } });
    expect(url).not.toHaveAttribute("aria-invalid");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Load models" }),
    );
    await waitFor(() => {
      expect(mocks.listEndpointModels).toHaveBeenCalledWith({
        baseUrl: "http://10.0.0.5:11434/v1",
      });
    });
    await within(dialog).findByRole("combobox", {
      name: "Add a model from the endpoint",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Show models" }),
    );
    await pickOption("qwen3:32b");
    expect(within(dialog).getByLabelText("Model ID")).toHaveValue("qwen3:32b");
    fireEvent.change(within(dialog).getByLabelText("Display name"), {
      target: { value: "Qwen3 32B" },
    });
    const maxOutput = within(dialog).getByLabelText("Maximum output (tokens)");
    fireEvent.change(maxOutput, { target: { value: "99999" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Test" }));
    expect(
      within(dialog).getByText(
        "Enter a whole number from 1 up to the context window.",
      ),
    ).toBeInTheDocument();
    expect(maxOutput).toHaveFocus();
    expect(mocks.testEndpoint).not.toHaveBeenCalled();
    for (const value of ["8.5", "1,234.567"]) {
      fireEvent.change(maxOutput, { target: { value } });
      expect(maxOutput).toHaveAttribute("aria-invalid", "true");
    }
    fireEvent.change(maxOutput, { target: { value: "8,192" } });
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "Supports thinking" }),
    );

    const draft: EndpointDraft = {
      name: "Ollama",
      baseUrl: "http://10.0.0.5:11434/v1",
      models: [
        {
          id: "qwen3:32b",
          name: "Qwen3 32B",
          contextWindow: 32_768,
          maxTokens: 8192,
          images: false,
          reasoning: true,
        },
      ],
    };
    fireEvent.click(within(dialog).getByRole("button", { name: "Test" }));
    expect(
      await within(dialog).findByText(
        "The test worked: Qwen3 32B answered in 0.5 s.",
      ),
    ).toBeInTheDocument();
    expect(mocks.testEndpoint).toHaveBeenCalledWith(draft);

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add endpoint" }),
    );
    await waitFor(() => {
      expect(mocks.saveEndpoint).toHaveBeenCalledWith(draft);
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(screen.getByText("No key, 10.0.0.5:11434")).toBeInTheDocument();
  });

  it("edits and deletes an endpoint", async () => {
    mocks.get.mockResolvedValue(withEndpoint(settingsOf()));
    mocks.saveEndpoint.mockResolvedValue(withEndpoint(settingsOf()));
    mocks.removeEndpoint.mockResolvedValue(settingsOf());
    renderSection();

    fireEvent.click(await screen.findByRole("button", { name: "Edit Ollama" }));
    let dialog = await screen.findByRole("dialog", { name: "Ollama" });
    expect(within(dialog).getByLabelText("Base URL")).toHaveValue(
      "http://10.0.0.5:11434/v1",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Add model" }));
    const ids = within(dialog).getAllByLabelText("Model ID");
    expect(ids[1]).toHaveFocus();
    fireEvent.change(ids[1] as HTMLElement, { target: { value: "qwen3:32b" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      within(dialog).getAllByText("Another model has this ID."),
    ).toHaveLength(2);
    fireEvent.click(
      within(dialog).getAllByRole("button", {
        name: "Remove qwen3:32b",
      })[1] as HTMLElement,
    );
    expect(within(dialog).getAllByLabelText("Model ID")).toHaveLength(1);
    expect(within(dialog).getByLabelText("Model ID")).toHaveFocus();
    fireEvent.change(within(dialog).getByLabelText("Ollama API key"), {
      target: { value: "new-key" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mocks.saveEndpoint).toHaveBeenCalledWith({
        id: "custom-abcdefgh",
        ...endpointProvider.endpoint,
        key: "new-key",
      });
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Edit Ollama" }));
    dialog = await screen.findByRole("dialog", { name: "Ollama" });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete endpoint" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(mocks.removeEndpoint).toHaveBeenCalledWith({
        id: "custom-abcdefgh",
      });
    });
  });

  it("removes the saved key of an endpoint and drops it for a new address", async () => {
    const saved = { ...endpointProvider, status: "apiKey" as const };
    mocks.get.mockResolvedValue({
      ...settingsOf(),
      providers: [...settingsOf().providers, saved],
    });
    mocks.saveEndpoint.mockResolvedValue(withEndpoint(settingsOf()));
    mocks.listEndpointModels.mockResolvedValue({ ok: true, ids: ["a"] });
    renderSection();

    fireEvent.click(await screen.findByRole("button", { name: "Edit Ollama" }));
    const dialog = await screen.findByRole("dialog", { name: "Ollama" });
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "Remove the saved key" }),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Load models" }),
    );
    await waitFor(() => {
      expect(mocks.listEndpointModels).toHaveBeenCalledWith({
        baseUrl: "http://10.0.0.5:11434/v1",
      });
    });
    expect(
      await within(dialog).findByText("The endpoint lists 1 model."),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mocks.saveEndpoint).toHaveBeenCalledWith({
        id: "custom-abcdefgh",
        ...endpointProvider.endpoint,
        clearKey: true,
      });
    });
  });

  it("loads models with the saved key and drops a stale list", async () => {
    const saved = { ...endpointProvider, status: "apiKey" as const };
    mocks.get.mockResolvedValue({
      ...settingsOf(),
      providers: [...settingsOf().providers, saved],
    });
    let answer: (value: unknown) => void = () => undefined;
    mocks.listEndpointModels.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    renderSection();

    fireEvent.click(await screen.findByRole("button", { name: "Edit Ollama" }));
    const dialog = await screen.findByRole("dialog", { name: "Ollama" });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Load models" }),
    );
    await waitFor(() => {
      expect(mocks.listEndpointModels).toHaveBeenCalledWith({
        baseUrl: "http://10.0.0.5:11434/v1",
        id: "custom-abcdefgh",
      });
    });
    fireEvent.change(within(dialog).getByLabelText("Base URL"), {
      target: { value: "http://10.0.0.5:11434/openai/v1" },
    });
    answer({ ok: true, ids: ["old"] });

    await waitFor(() => {
      expect(
        within(dialog).getByRole("button", { name: "Load models" }),
      ).not.toHaveAttribute("aria-disabled", "true");
    });
    expect(within(dialog).queryByText(/The endpoint lists/)).toBeNull();
  });

  it("does not offer the saved key for another address", async () => {
    const saved = { ...endpointProvider, status: "apiKey" as const };
    mocks.get.mockResolvedValue({
      ...settingsOf(),
      providers: [...settingsOf().providers, saved],
    });
    mocks.listEndpointModels.mockResolvedValue({ ok: true, ids: [] });
    renderSection();

    fireEvent.click(await screen.findByRole("button", { name: "Edit Ollama" }));
    const dialog = await screen.findByRole("dialog", { name: "Ollama" });
    fireEvent.change(within(dialog).getByLabelText("Base URL"), {
      target: { value: "http://10.0.0.6/v1" },
    });

    expect(
      within(dialog).queryByRole("checkbox", { name: "Remove the saved key" }),
    ).toBeNull();
    expect(
      within(dialog).getByText(/The address changed, so the saved key/),
    ).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Load models" }),
    );
    await waitFor(() => {
      expect(mocks.listEndpointModels).toHaveBeenCalledWith({
        baseUrl: "http://10.0.0.6/v1",
      });
    });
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
        "API key, Zero data retention, No data collection",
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

  it("shows each tier and saves a model through its dialog", async () => {
    const statuses = { anthropic: "apiKey", openrouter: "apiKey" } as const;
    const medium = {
      primary: {
        provider: "anthropic",
        modelId: "anthropic-small",
        thinkingLevel: "off",
      },
      fallback: null,
    } as const;
    mocks.get.mockResolvedValue(
      settingsOf(statuses, {
        tiers: { assistant: null, small: null, medium, large: null },
        ready: true,
      }),
    );
    mocks.setTierSlot.mockImplementation((input: TierSlotSetInput) =>
      Promise.resolve(
        settingsOf(statuses, {
          tiers: {
            assistant: null,
            small: null,
            medium,
            large:
              input.selection === null
                ? null
                : { primary: input.selection, fallback: null },
          },
          ready: true,
        }),
      ),
    );
    renderSection();

    expect(
      await screen.findByRole("button", {
        name: "Medium Primary Anthropic Small · Off",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Medium Fallback None" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Small Fallback Same as Medium" }),
    ).toBeDisabled();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Large Primary Same as Medium, Anthropic Small · Off",
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Model for Large",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Show providers" }),
    );
    await pickOption("OpenRouter");
    fireEvent.click(
      await screen.findByRole("radio", { name: /OpenRouter Large/ }),
    );
    expect(
      within(dialog).getByRole("combobox", { name: "Thinking" }),
    ).toHaveTextContent("Low");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mocks.setTierSlot).toHaveBeenCalledWith({
        tier: "large",
        role: "primary",
        selection: {
          provider: "openrouter",
          modelId: "openrouter-large",
          thinkingLevel: "low",
        },
      });
    });
    expect(
      await screen.findByRole("button", {
        name: "Large Primary OpenRouter Large · Low",
      }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(screen.getByText("Model saved.")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Large Primary OpenRouter Large · Low",
      }),
    );
    const again = await screen.findByRole("dialog");
    fireEvent.click(
      within(again).getByRole("button", { name: "Same as Medium" }),
    );
    await waitFor(() => {
      expect(mocks.setTierSlot).toHaveBeenLastCalledWith({
        tier: "large",
        role: "primary",
        selection: null,
      });
    });
  });

  it("prefills Medium for the assistant and lets it choose less thinking without copying the fallback", async () => {
    const primary = {
      provider: "anthropic",
      modelId: "anthropic-small",
      thinkingLevel: "medium",
    } as const;
    const fallback = {
      provider: "openrouter",
      modelId: "openrouter-small",
      thinkingLevel: "off",
    } as const;
    const medium = { primary, fallback };
    const tiers = { assistant: null, small: null, medium, large: null };
    const statuses = { anthropic: "apiKey", openrouter: "apiKey" } as const;
    const initial = settingsOf(statuses, { tiers, ready: true });
    mocks.get.mockResolvedValue(initial);
    const own = { ...primary, thinkingLevel: "low" } as const;
    mocks.setTierSlot
      .mockResolvedValueOnce(
        settingsOf(statuses, {
          tiers: { ...tiers, assistant: { primary: own, fallback: null } },
          ready: true,
        }),
      )
      .mockResolvedValueOnce(initial);
    renderSection();
    fireEvent.click(
      await screen.findByRole("button", {
        name: /^Assistant Primary Same as Medium, Anthropic Small/,
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Model for the assistant",
    });
    expect(
      within(dialog).getByRole("radio", { name: /Anthropic Small/ }),
    ).toBeChecked();
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Thinking" }));
    await pickOption("Low");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByRole("button", { name: "Assistant Fallback None" }),
    ).toBeEnabled();
    expect(mocks.setTierSlot).toHaveBeenCalledWith({
      tier: "assistant",
      role: "primary",
      selection: own,
    });
    fireEvent.click(screen.getByRole("button", { name: /^Medium Fallback/ }));
    expect(
      await screen.findByText("Also changes Small and Large."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      screen.getByRole("button", { name: /^Assistant Primary Anthropic/ }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Same as Medium" }),
    );
    expect(
      await screen.findByRole("button", {
        name: /^Assistant Fallback Same as Medium, OpenRouter/,
      }),
    ).toBeDisabled();
    expect(mocks.setTierSlot).toHaveBeenLastCalledWith({
      tier: "assistant",
      role: "primary",
      selection: null,
    });
  });

  it("explains which choices switch, lose a fallback or stop when deleting a provider", async () => {
    const anthropic = {
      provider: "anthropic",
      modelId: "anthropic-small",
      thinkingLevel: "off",
    } as const;
    const openrouter = {
      provider: "openrouter",
      modelId: "openrouter-small",
      thinkingLevel: "low",
    } as const;
    mocks.get.mockResolvedValue(
      settingsOf(
        { anthropic: "apiKey", openrouter: "apiKey" },
        {
          ready: true,
          tiers: {
            assistant: null,
            small: { primary: anthropic, fallback: null },
            medium: { primary: anthropic, fallback: openrouter },
            large: { primary: openrouter, fallback: anthropic },
          },
        },
      ),
    );
    renderSection();
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit Anthropic" }),
    );
    expect(
      await screen.findByText(
        /Assistant, Small, and Medium, and the fallback of Large/,
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete provider" }));
    const warning = await screen.findByRole("alertdialog");
    expect(warning).toHaveTextContent(
      "Fallback models will take over for Assistant and Medium.",
    );
    expect(warning).toHaveTextContent(
      "Small cannot work until you choose another model.",
    );
    expect(warning).toHaveTextContent(
      "Fallbacks will be unavailable for Large.",
    );
  });

  it("does not save a fallback that matches the primary", async () => {
    mocks.get.mockResolvedValue(
      settingsOf(
        { anthropic: "apiKey" },
        {
          tiers: {
            assistant: null,
            small: null,
            medium: {
              primary: {
                provider: "anthropic",
                modelId: "anthropic-small",
                thinkingLevel: "off",
              },
              fallback: null,
            },
            large: null,
          },
          ready: true,
        },
      ),
    );
    renderSection();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Medium Fallback None",
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Fallback for Medium",
    });
    const save = within(dialog).getByRole("button", { name: "Save" });
    fireEvent.click(save);
    expect(
      await within(dialog).findByText(
        "Choose a provider, a model and a thinking level.",
      ),
    ).toHaveFocus();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Show providers" }),
    );
    await pickOption("Anthropic");
    fireEvent.click(
      await screen.findByRole("radio", { name: /Anthropic Small/ }),
    );
    expect(
      await within(dialog).findByText(
        "Choose a fallback model that differs from the primary.",
      ),
    ).toBeInTheDocument();
    expect(save).toBeDisabled();
    expect(mocks.setTierSlot).not.toHaveBeenCalled();
  });

  it("marks a tier model whose provider is not set up, and says what clearing a tier removes", async () => {
    mocks.get.mockResolvedValue(
      settingsOf(
        { anthropic: "apiKey" },
        {
          tiers: {
            assistant: null,
            small: {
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
            },
            medium: {
              primary: {
                provider: "anthropic",
                modelId: "anthropic-large",
                thinkingLevel: "low",
              },
              fallback: null,
            },
            large: {
              primary: {
                provider: "anthropic",
                modelId: "anthropic-gone",
                thinkingLevel: "off",
              },
              fallback: null,
            },
          },
          ready: true,
        },
      ),
    );
    renderSection();

    expect(
      await screen.findByRole("button", {
        name: "Small Fallback OpenRouter Small · Off",
      }),
    ).toHaveAccessibleDescription("Fallback: OpenRouter is not set up.");
    expect(
      screen.getByRole("button", {
        name: "Large Primary anthropic-gone · Off",
      }),
    ).toHaveAccessibleDescription(
      "The model is not available. Choose another model.",
    );
    expect(
      screen.getByRole("button", {
        name: "Small Primary Anthropic Small · Off",
      }),
    ).not.toHaveAccessibleDescription();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Small Primary Anthropic Small · Off",
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Model for Small",
    });
    expect(
      within(dialog).getByRole("button", { name: "Same as Medium" }),
    ).toHaveAccessibleDescription(
      "“Same as Medium” replaces the model, thinking and fallback of Small.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Medium Primary Anthropic Large · Low",
      }),
    );
    const medium = await screen.findByRole("dialog", {
      name: "Model for Medium",
    });
    expect(
      within(medium).queryByRole("button", { name: "Same as Medium" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the dialog open while a save runs, and closes without a request when nothing changed", async () => {
    const statuses = { anthropic: "apiKey" } as const;
    const settings = settingsOf(statuses, {
      tiers: {
        assistant: null,
        small: null,
        medium: {
          primary: {
            provider: "anthropic",
            modelId: "anthropic-small",
            thinkingLevel: "off",
          },
          fallback: null,
        },
        large: null,
      },
      ready: true,
    });
    mocks.get.mockResolvedValue(settings);
    const pending = Promise.withResolvers<ModelSettingsDto>();
    mocks.setTierSlot.mockReturnValue(pending.promise);
    renderSection();

    const cell = await screen.findByRole("button", {
      name: "Medium Primary Anthropic Small · Off",
    });
    fireEvent.click(cell);
    let dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(mocks.setTierSlot).not.toHaveBeenCalled();
    expect(screen.queryByText("Model saved.")).not.toBeInTheDocument();

    fireEvent.click(cell);
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Thinking" }));
    await pickOption("Low");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mocks.setTierSlot).toHaveBeenCalledTimes(1);
    });
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(
      within(dialog).getByRole("button", { name: "Save" }),
    ).toBeInTheDocument();

    pending.resolve(settings);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(screen.getByText("Model saved.")).toBeInTheDocument();
  });

  it("shows when the fallback model of a tier is in use", async () => {
    vi.useFakeTimers();
    try {
      const settings = settingsOf(
        { anthropic: "apiKey", openrouter: "apiKey" },
        {
          tiers: {
            assistant: null,
            small: null,
            medium: null,
            large: {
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
            },
          },
          fallbackActive: [
            {
              tier: "large",
              until: new Date(Date.now() + 60000).toISOString(),
              error: "429 rate limited",
            },
          ],
        },
      );
      mocks.get
        .mockResolvedValueOnce(settings)
        .mockResolvedValue({ ...settings, fallbackActive: [] });
      renderSection();
      await act(() => vi.advanceTimersByTimeAsync(100));

      expect(
        screen.getByText(/Anthropic Small failed \(429 rate limited\)/),
      ).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(59800));
      expect(mocks.get).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(mocks.get).toHaveBeenCalledTimes(2);
      expect(screen.queryByText(/429 rate limited/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("warns when the medium tier has no model or its provider is not set up", async () => {
    mocks.get.mockResolvedValue(settingsOf({ openrouter: "apiKey" }));
    const view = renderSection();

    expect(
      await screen.findByText(
        "Choose a primary model for Medium so agents can work.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Medium Primary Choose a model" }),
    ).toHaveAccessibleDescription(/Choose a primary model/);
    view.unmount();

    mocks.get.mockResolvedValue(
      settingsOf(
        { openrouter: "apiKey" },
        {
          tiers: {
            assistant: null,
            small: null,
            medium: {
              primary: {
                provider: "anthropic",
                modelId: "anthropic-small",
                thinkingLevel: "off",
              },
              fallback: null,
            },
            large: null,
          },
        },
      ),
    );
    renderSection();

    const assistant = await screen.findByRole("button", {
      name: /^Assistant Primary/,
    });
    expect(assistant).toHaveAccessibleDescription(
      "Anthropic is not set up. The assistant cannot answer.",
    );
    fireEvent.click(
      within(
        screen.getByRole("heading", { name: "Assistant" }).closest("li") ??
          document.body,
      ).getByRole("button", { name: "Set up Anthropic" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Anthropic" });
    expect(
      within(dialog).getByLabelText("Anthropic API key"),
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
