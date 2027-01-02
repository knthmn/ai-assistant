import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type {
  AgentSelection,
  ModelCatalogDto,
  ModelProviderDto,
  ModelSettingsDto,
  SelectionIssue,
} from "@/definitions/models.defn";

import { ModelSettingsSection } from "./ModelSettingsSection";

const mocks = vi.hoisted(() => ({ get: vi.fn(), refreshCatalog: vi.fn() }));

vi.mock("@/lib/orpc", () => ({ client: { models: mocks } }));

const NONE = { count: 0, names: [] };

function catalog(change: Partial<ModelCatalogDto> = {}): ModelCatalogDto {
  return {
    source: "pi",
    checking: false,
    checkedAt: null,
    empty: false,
    added: NONE,
    skipped: NONE,
    incomplete: NONE,
    failure: null,
    ...change,
  };
}

function provider(
  id: ModelProviderDto["id"],
  name: string,
  change: Partial<ModelCatalogDto> = {},
): ModelProviderDto {
  return {
    id,
    endpoint: null,
    name,
    acceptsApiKey: id !== "claude-code",
    signIn: id === "claude-code" ? id : null,
    status: id === "claude-code" ? "oauth" : "apiKey",
    models: [{ id: "one", name: "Model One", thinkingLevels: ["low"] }],
    catalog: catalog({
      source: id === "claude-code" ? "claude" : "pi",
      ...change,
    }),
  };
}

function settingsOf(
  providers: ModelProviderDto[],
  change: Partial<ModelSettingsDto> = {},
): ModelSettingsDto {
  return {
    tiers: { assistant: null, small: null, medium: null, large: null },
    ready: true,
    fallbackActive: [],
    providers,
    selections: [],
    catalogRefresh: { running: false, checked: 0, total: 0 },
    options: {
      openrouter: { region: "global", zdr: true, denyDataCollection: true },
      anthropic: { inferenceGeo: "global" },
      openai: { region: "global" },
    },
    claudeCode: { found: true, version: "3.4.1" },
    ...change,
  };
}

function show(settings: ModelSettingsDto) {
  mocks.get.mockResolvedValue(settings);
  render(
    <ComponentTestingProvider>
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: {
              queries: { retry: false },
              mutations: { retry: false },
            },
          })
        }
      >
        <ModelSettingsSection />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
}

const checkedAt = new Date().toISOString();

beforeEach(() => {
  mocks.get.mockReset();
  mocks.refreshCatalog.mockReset();
});

describe("model refresh", () => {
  it("starts a refresh, follows it and shows the result", async () => {
    show(settingsOf([provider("google", "Google")]));
    const button = await screen.findByRole("button", {
      name: "Refresh models",
    });
    expect(screen.getByText("Never checked")).toBeInTheDocument();

    mocks.refreshCatalog.mockResolvedValue(
      settingsOf([provider("google", "Google", { checking: true })], {
        catalogRefresh: { running: true, checked: 0, total: 1 },
      }),
    );
    mocks.get.mockResolvedValue(
      settingsOf([
        provider("google", "Google", {
          checkedAt,
          added: { count: 1, names: ["Gemini 4"] },
        }),
      ]),
    );
    fireEvent.click(button);

    expect(await screen.findByText("0 of 1 checked")).toBeInTheDocument();
    expect(screen.getByText("Checking")).toBeInTheDocument();
    expect(
      await screen.findByText("New: Gemini 4", {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.getByText("Checked just now")).toBeInTheDocument();
  });

  it("reports a refresh that could not start", async () => {
    mocks.refreshCatalog.mockRejectedValue(new Error("offline"));
    show(settingsOf([provider("google", "Google")]));
    fireEvent.click(
      await screen.findByRole("button", { name: "Refresh models" }),
    );
    expect(
      await screen.findByText("Could not refresh the models."),
    ).toBeInTheDocument();
  });

  it("shows the result of each provider", async () => {
    show(
      settingsOf([
        provider("google", "Google", {
          checkedAt,
          added: { count: 14, names: ["A", "B", "C"] },
          skipped: { count: 2, names: ["Nova", "Yi"] },
        }),
        provider("groq", "Groq", { checkedAt }),
        provider("zai", "Z.AI", { checkedAt, empty: true }),
        provider("openai", "OpenAI", {
          failure: { type: "failed", at: checkedAt },
        }),
      ]),
    );

    expect(
      await screen.findByText("14 new: A, B and 12 more"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "2 models skipped because this app version cannot run them: Nova, Yi",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("No new models")).toBeInTheDocument();
    expect(
      screen.getByText("The list was empty. Built-in models are shown."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Could not load the model list."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^Checked just now/).closest("[role=status]"),
    ).toHaveTextContent("1 provider could not be checked.");
  });

  it.each([
    ["missingCli", /^Claude Code is not installed on the server\. Last/],
    ["unsupported", /^This Claude Code version cannot list models\. Last/],
    ["signInChanged", /^Claude sign-in changed\. Refresh again\.$/],
  ] as const)("explains the Claude failure %s", async (type, text) => {
    show(
      settingsOf([
        provider("claude-code", "Claude", {
          checkedAt,
          failure: { type, at: checkedAt },
        }),
      ]),
    );
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("says once that the app version is too old for every list", async () => {
    const failure = { type: "unsupported", at: checkedAt } as const;
    show(
      settingsOf([
        provider("google", "Google", { failure }),
        provider("groq", "Groq", { failure }),
      ]),
    );
    expect(
      await screen.findAllByText(
        /This app version can no longer load the model list\. Update the app\./,
      ),
    ).toHaveLength(1);
  });

  it.each([
    ["omits", ["2020-01-05T10:00:00.000Z", "2020-02-05T10:00:00.000Z"], null],
    ["shows", ["2020-01-05T10:00:00.000Z", "2020-01-05T10:00:02.000Z"], "2020"],
  ] as const)(
    "%s the shared check time of the unsupported lists, not of Claude",
    async (_verb, [google, groq], year) => {
      const failure = { type: "unsupported", at: checkedAt } as const;
      show(
        settingsOf([
          provider("claude-code", "Claude", { checkedAt }),
          provider("google", "Google", { checkedAt: google, failure }),
          provider("groq", "Groq", { checkedAt: groq, failure }),
        ]),
      );
      const status = (
        await screen.findByText(/This app version can no longer load/)
      ).closest("[role=status]");
      expect(status).not.toHaveTextContent("Today");
      if (year === null) expect(status).not.toHaveTextContent("Last checked");
      else expect(status?.textContent).toMatch(/Last checked .*2020/);
    },
  );

  it("opens the sign-in and lists the details", async () => {
    show(
      settingsOf([
        provider("claude-code", "Claude", {
          checkedAt,
          incomplete: { count: 1, names: ["Claude Next"] },
          failure: { type: "signIn", at: checkedAt },
        }),
      ]),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));

    const dialog = await screen.findByRole("dialog", { name: "Claude" });
    const models = within(dialog).getByRole("region", { name: "Models" });
    expect(models).toHaveTextContent("1 model from the last good check");
    expect(models).toHaveTextContent("Version 3.4.1");
    fireEvent.click(
      within(models).getByRole("button", {
        name: "1 model with incomplete details",
      }),
    );
    expect(await within(models).findByText("Claude Next")).toBeInTheDocument();
  });
});

describe("selection warnings", () => {
  const primary: AgentSelection = {
    provider: "claude-code",
    modelId: "gone",
    thinkingLevel: "max",
  };
  const fallback: AgentSelection = {
    provider: "google",
    modelId: "one",
    thinkingLevel: "low",
  };

  function withIssue(
    issue: SelectionIssue,
    options: { fallback?: AgentSelection; fallbackAvailable?: boolean } = {},
  ) {
    return settingsOf(
      [provider("claude-code", "Claude"), provider("google", "Google")],
      {
        ready: options.fallback !== undefined,
        tiers: {
          assistant: null,
          small: null,
          medium: { primary, fallback: options.fallback ?? null },
          large: null,
        },
        selections: [
          {
            selection: primary,
            modelName: "Claude Opus 5.5",
            available: true,
            issue,
          },
          {
            selection: fallback,
            modelName: "Model One",
            available: options.fallbackAvailable ?? true,
            issue: null,
          },
        ],
      },
    );
  }

  it("warns about a kept choice", async () => {
    const kept = withIssue({ state: "kept", reason: "unlisted" });
    show({ ...kept, ready: true });
    const button = await screen.findByRole("button", {
      name: "Medium Primary Claude Opus 5.5 · Maximum",
    });
    expect(button).toHaveAccessibleDescription(
      "Claude no longer lists Claude Opus 5.5. Your choice is kept, but it may stop working.",
    );
  });

  it("names the fallback of a blocked choice and its followers", async () => {
    show(
      withIssue(
        {
          state: "blocked",
          reason: "aliasMoved",
          alias: "opus",
          newModel: "Claude Opus 5.6",
        },
        { fallback },
      ),
    );
    expect(
      await screen.findByText(
        "Claude’s “opus” now means Claude Opus 5.6, so this choice is blocked. Medium uses its fallback.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Large uses Medium’s fallback too."),
    ).toBeInTheDocument();
  });

  it("says when a blocked choice cannot answer", async () => {
    show(withIssue({ state: "blocked", reason: "levelRemoved" }));
    expect(
      await screen.findByText(
        "Claude no longer offers Maximum thinking for this model. Medium has no fallback, so it cannot be used until you choose again.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.queryByText(/The medium primary model is not available/),
      ).toBeNull();
    });
  });

  it("does not promise a fallback that is not available", async () => {
    show(
      withIssue(
        { state: "blocked", reason: "aliasUnlisted", alias: "opus" },
        { fallback, fallbackAvailable: false },
      ),
    );
    expect(
      await screen.findByText(
        "Claude no longer lists “opus”, and the fallback of Medium is not available either. Medium cannot be used until you choose again.",
      ),
    ).toBeInTheDocument();
  });
});
