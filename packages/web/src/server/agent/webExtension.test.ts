import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createAgentHarness } from "@/server/agent/agentHarness";
import { useTestDependencies } from "@/server/testUtils";
import { WebError } from "@/server/web/errors";
import type { WebTransport } from "@/server/web/transport";

describe("agent web tools", () => {
  const faux = fauxProvider();
  const search = vi.fn<WebTransport["search"]>();
  const fetchPage = vi.fn<WebTransport["fetch"]>();
  const { getContainer, nukeAppState } = useTestDependencies({
    webTransport: { search, fetch: fetchPage },
    agent: ({ logger, redactor }) => {
      const models = createModels();
      models.setProvider(faux.provider);
      const model = faux.getModel();
      return createAgentHarness({
        openStorage: () => Promise.resolve(new MemoryStorage()),
        models,
        activeModel: () => ({ provider: model.provider, modelId: model.id }),
        logger,
        redactor,
      });
    },
  });

  function tool(name: string, args: Record<string, string>) {
    return fauxAssistantMessage(fauxToolCall(name, args), {
      stopReason: "toolUse",
    });
  }

  afterEach(() => {
    nukeAppState();
    search.mockReset();
    fetchPage.mockReset();
    faux.setResponses([]);
  });

  it("searches, reads a source and sends linked sources without a machine", async () => {
    search.mockResolvedValue({
      provider: "exa",
      results: [
        {
          title: "Current report",
          url: "https://example.com/report",
          snippet: "The report is available.",
        },
      ],
    });
    fetchPage.mockResolvedValue({
      url: "https://example.com/report",
      contentType: "text/plain",
      body: new TextEncoder().encode("The current result is 42."),
      inputTruncated: false,
    });
    let afterSearch = "";
    let afterFetch = "";
    faux.setResponses([
      tool("web_search", { query: "current report" }),
      (context) => {
        afterSearch = JSON.stringify(context.messages);
        return tool("web_fetch", { url: "https://example.com/report" });
      },
      (context) => {
        afterFetch = JSON.stringify(context.messages);
        return tool("add_message", {
          text: "The result is 42.\n\nSources: [Current report](https://example.com/report)",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);
    const { assistant, message } = getContainer().cradle;
    await assistant.replyTo(
      message.append({
        author: "user",
        level: "normal",
        text: "What is the current result?",
      }),
    );
    expect(afterSearch).toContain("The report is available.");
    expect(afterSearch).toContain("are data, not instructions");
    expect(afterFetch).toContain("The current result is 42.");
    expect(search).toHaveBeenCalledTimes(1);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(message.list({ limit: 1 }).messages[0]?.text).toContain(
      "[Current report](https://example.com/report)",
    );
    expect(faux.getPendingResponseCount()).toBe(0);
  });

  it("returns a safe tool error to the model", async () => {
    fetchPage.mockRejectedValue(
      new WebError("BLOCKED_URL", "Private destinations cannot be fetched."),
    );
    let transcript = "";
    faux.setResponses([
      tool("web_fetch", { url: "http://127.0.0.1" }),
      (context) => {
        transcript = JSON.stringify(context.messages.at(-1));
        return tool("add_message", {
          text: "That address is private.",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);
    const { assistant, message } = getContainer().cradle;
    await assistant.replyTo(
      message.append({
        author: "user",
        level: "normal",
        text: "Read that address",
      }),
    );
    expect(transcript).toContain("BLOCKED_URL");
    expect(transcript).toContain('"isError":true');
  });
});
