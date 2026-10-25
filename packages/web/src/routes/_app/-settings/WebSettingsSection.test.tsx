import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { chooseOption, ComponentTestingProvider } from "@/components/testUtils";
import type {
  WebSettingsDto,
  WebSettingsUpdateInput,
} from "@/definitions/webSettings.defn";

import { WebSettingsSection } from "./WebSettingsSection";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({
  client: { webSettings: { get: mocks.get, update: mocks.update } },
}));

const defaults: WebSettingsDto = {
  provider: "exa",
  configured: { exa: false, brave: false },
};

function renderSection() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<WebSettingsSection />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ComponentTestingProvider>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </ComponentTestingProvider>
    ),
  });
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((fulfill) => {
    resolve = fulfill;
  });
  return { promise, resolve };
}

describe("WebSettingsSection", () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.update.mockReset();
    mocks.get.mockResolvedValue(defaults);
    mocks.update.mockImplementation((input: WebSettingsUpdateInput) =>
      Promise.resolve({
        provider: input.provider,
        configured: {
          ...defaults.configured,
          [input.provider]: input.apiKey !== undefined,
        },
      }),
    );
  });

  it("shows accessible loading and query error states", async () => {
    const load = deferred<WebSettingsDto>();
    mocks.get.mockReturnValueOnce(load.promise);
    renderSection();

    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading web search settings…",
    );

    load.resolve(defaults);
    expect(
      await screen.findByRole("combobox", { name: "Default search provider" }),
    ).toBeInTheDocument();
  });

  it("shows a query error and retries", async () => {
    mocks.get.mockRejectedValueOnce(new Error("offline"));
    renderSection();

    expect(
      await screen.findByText("Could not load web search settings. Try again."),
    ).toBeVisible();

    mocks.get.mockResolvedValueOnce(defaults);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("combobox", { name: "Default search provider" }),
    ).toBeInTheDocument();
  });

  it("offers keyless Exa as the default", async () => {
    renderSection();

    const provider = await screen.findByRole("combobox", {
      name: "Default search provider",
    });
    expect(provider.textContent).toBe("Exa");
    const key = screen.getByLabelText("Exa API key (optional)");
    expect(key).toHaveAttribute("type", "password");
    expect(key).not.toHaveAttribute("placeholder");
    expect(key).toHaveAccessibleDescription(
      "Without a key, Exa search is free with rate limits. Add a key for higher limits.",
    );
    expect(
      screen.queryByRole("button", { name: "Remove saved key" }),
    ).toBeNull();
  });

  it("marks a saved key in the empty field", async () => {
    mocks.get.mockResolvedValue({
      provider: "brave",
      configured: { exa: false, brave: true },
    });
    renderSection();

    const key = await screen.findByLabelText("Brave API key");
    expect(key).toHaveValue("");
    expect(key).toHaveAttribute("placeholder", "••••••••");
    expect(key).toHaveAccessibleDescription(
      "A key is saved. Leave this blank to keep it.",
    );
  });

  it("clears an unsaved key when the provider changes", async () => {
    renderSection();
    await screen.findByRole("combobox", { name: "Default search provider" });
    const key = screen.getByLabelText("Exa API key (optional)");
    fireEvent.change(key, { target: { value: "unsaved-secret" } });

    await chooseOption("Default search provider", "Brave");

    expect(screen.getByLabelText("Brave API key")).toHaveValue("");
    expect(screen.getByText("Brave search needs an API key.")).toBeVisible();
  });

  it("saves a provider switch without replacing a blank key", async () => {
    renderSection();
    await screen.findByRole("combobox", { name: "Default search provider" });
    await chooseOption("Default search provider", "Brave");

    fireEvent.click(
      screen.getByRole("button", { name: "Save web search settings" }),
    );

    await waitFor(() => {
      expect(mocks.update).toHaveBeenCalledWith({ provider: "brave" });
    });
    expect(screen.getByText("Web search settings saved.")).toBeVisible();
  });

  it("requires an explicit remove choice before saving key removal", async () => {
    mocks.get.mockResolvedValue({
      provider: "exa",
      configured: { exa: true, brave: true },
    });
    mocks.update.mockResolvedValue({
      provider: "exa",
      configured: { exa: false, brave: true },
    });
    renderSection();
    await screen.findByRole("combobox", { name: "Default search provider" });

    fireEvent.click(screen.getByRole("button", { name: "Remove saved key" }));
    expect(
      screen.getByText("The saved key will be removed when you save."),
    ).toBeVisible();
    expect(screen.getByLabelText("Exa API key (optional)")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Keep saved key" }),
    ).toBeVisible();
    expect(mocks.update).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Save web search settings" }),
    );
    await waitFor(() => {
      expect(mocks.update).toHaveBeenCalledWith({
        provider: "exa",
        removeKey: true,
      });
    });
  });

  it("keeps the key and focuses inline feedback when saving fails", async () => {
    mocks.update.mockRejectedValue(new Error("offline"));
    renderSection();
    const key = await screen.findByLabelText("Exa API key (optional)");
    fireEvent.change(key, { target: { value: "keep-on-error" } });

    fireEvent.click(
      screen.getByRole("button", { name: "Save web search settings" }),
    );

    const error = await screen.findByText(
      "Could not save web search settings. Try again.",
    );
    await waitFor(() => {
      expect(error).toHaveFocus();
    });
    expect(key).toHaveValue("keep-on-error");
  });

  it("disables concurrent submissions while saving", async () => {
    const save = deferred<WebSettingsDto>();
    mocks.update.mockReturnValue(save.promise);
    renderSection();
    const button = await screen.findByRole("button", {
      name: "Save web search settings",
    });

    fireEvent.click(button);

    await waitFor(() => {
      expect(button).toHaveAttribute("aria-disabled", "true");
    });
    const form = button.closest("form");
    if (form === null) throw new Error("save button is outside the form");
    fireEvent.submit(form);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    save.resolve(defaults);
  });
});
