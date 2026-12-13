import type { ConversationId, TaskGraph } from "@earendil-works/pi-durable";
import { createBashTool } from "@earendil-works/pi-durable/tools";
import { describe, expect, it } from "vite-plus/test";

import type { AgentRecord } from "@/server/agent/agentRegistry";
import {
  applyToolCall,
  buildLiveStatus,
  type LiveStatusState,
  normalizeStep,
  summarizeToolCall,
  withStepField,
  workingConversations,
} from "@/server/agent/liveStatusExtension";
import { prepareTools } from "@/server/vendor/pi-claude-code/transcript";

function call(
  tool: string,
  args: Record<string, unknown>,
  step?: string,
  now = 1,
  run = "1",
) {
  return { run, tool, args, step, now };
}

const AGENT: AgentRecord = {
  name: "flights",
  conversationId: 7 as ConversationId,
  firstTask: "Compare flights from Sydney",
  lastSentAt: 100,
  reportedAnswers: [],
  threadId: "00000000-0000-7000-8000-000000000001",
  title: "Comparing flights",
};

describe("summarizeToolCall", () => {
  it("maps tools to detail kinds with their domains", () => {
    expect(summarizeToolCall("web_search", { query: "x" }).kind).toBe("search");
    expect(
      summarizeToolCall("web_fetch", { url: "https://www.air.example/au" }),
    ).toEqual({ kind: "fetch", domains: ["air.example"], name: null });
    expect(
      summarizeToolCall("bash", {
        command:
          "agent-browser --session flights open https://flights.example/x",
      }),
    ).toEqual({ kind: "browser", domains: ["flights.example"], name: null });
    expect(summarizeToolCall("bash", { command: "ls" }).kind).toBe("command");
    expect(summarizeToolCall("run_subagent", { name: "cold-read" })).toEqual({
      kind: "subagent",
      domains: [],
      name: "cold-read",
    });
    expect(summarizeToolCall("declare_secret", {}).kind).toBe("other");
    expect(
      summarizeToolCall("bash", {
        command:
          "agent-browser open https://x-access-token:abc@code.example/a https://tok3n@api.example.com/x",
      }).domains,
    ).toEqual(["code.example", "api.example.com"]);
    expect(
      summarizeToolCall("bash", {
        command:
          "agent-browser open https://example.com), https://x.example; curl https://b.example|grep a https://c.example.",
      }).domains,
    ).toEqual(["example.com", "x.example", "b.example", "c.example"]);
  });
});

describe("applyToolCall", () => {
  it("counts calls of one kind, keeps the newest three steps and ignores a repeated step", () => {
    const state: LiveStatusState = { steps: [] };
    applyToolCall(
      state,
      call("web_fetch", { url: "https://a.example" }, "One", 1),
    );
    applyToolCall(
      state,
      call("web_fetch", { url: "https://b.example" }, "One", 2),
    );
    applyToolCall(
      state,
      call("web_fetch", { url: "https://a.example" }, undefined, 3),
    );
    expect(state.steps).toEqual([{ text: "One", at: 1 }]);
    expect(state.detail).toEqual({
      kind: "fetch",
      count: 3,
      domains: ["a.example", "b.example"],
      name: null,
    });

    applyToolCall(
      state,
      call("web_fetch", { url: "https://c.example" }, "Two", 4),
    );
    expect(state.detail).toMatchObject({ count: 1, domains: ["c.example"] });
    applyToolCall(state, call("read", {}, "Three", 5));
    applyToolCall(state, call("read", {}, "Four", 6));
    expect(state.steps.map((step) => step.text)).toEqual([
      "Two",
      "Three",
      "Four",
    ]);
  });

  it("counts a replayed call once and redacts domains and names", () => {
    const state: LiveStatusState = { steps: [] };
    const redact = (text: string) => text.replaceAll("secret", "[secret]");
    const fetch = {
      ...call("web_fetch", { url: "https://secret.example.com" }),
      callId: "7:a",
      redact,
    };
    const other = { ...fetch, callId: "7:b" };
    applyToolCall(state, fetch);
    applyToolCall(state, other);
    applyToolCall(state, fetch);
    applyToolCall(state, other);
    expect(state.detail).toMatchObject({
      count: 2,
      domains: ["[secret].example.com"],
    });
  });

  it("starts over for a new run", () => {
    const state: LiveStatusState = { steps: [] };
    applyToolCall(state, call("read", {}, "Old", 1, "1"));
    applyToolCall(state, call("bash", { command: "ls" }, undefined, 5, "9"));
    expect(state).toMatchObject({ run: "9", startedAt: 5, steps: [] });
    expect(state.detail).toMatchObject({ kind: "command", count: 1 });
  });
});

describe("normalizeStep", () => {
  it("trims, flattens and limits the step", () => {
    expect(normalizeStep("a\n b")).toBe("a b");
    expect(normalizeStep("   ")).toBeUndefined();
    expect(normalizeStep(3)).toBeUndefined();
    expect(normalizeStep("x".repeat(200))).toHaveLength(80);
  });
});

describe("buildLiveStatus", () => {
  it("uses the title, thread and the steps of the current run", () => {
    const status = buildLiveStatus(
      AGENT,
      "4",
      {
        run: "4",
        startedAt: 200,
        steps: [
          { text: "Searching", at: 210 },
          { text: "Comparing", at: 250 },
        ],
        detail: { kind: "read", count: 2, domains: [], name: null },
      },
      300,
    );
    expect(status).toEqual({
      name: "flights",
      threadId: AGENT.threadId,
      title: "Comparing flights",
      steps: ["Searching", "Comparing"],
      detail: { kind: "read", count: 2, domains: [], name: null },
      startedAt: new Date(200),
      stepStartedAt: new Date(250),
    });
  });

  it("falls back to the first task and drops the steps of an earlier run", () => {
    const status = buildLiveStatus(
      { ...AGENT, title: null, threadId: null },
      "5",
      { run: "4", startedAt: 200, steps: [{ text: "Old", at: 210 }] },
      300,
    );
    expect(status).toMatchObject({
      title: "Compare flights from Sydney",
      threadId: null,
      steps: [],
      detail: null,
      startedAt: new Date(100),
      stepStartedAt: new Date(100),
    });
  });
});

describe("workingConversations", () => {
  it("lists conversations with a generation or tool task", () => {
    const graph = {
      tasks: {
        "1": { kind: "pi.generation", conversationId: 2 },
        "2": { kind: "pi.tool", conversationId: 3 },
        "3": { kind: "agent.reporter", conversationId: 4 },
      },
    } as unknown as TaskGraph;
    expect([...workingConversations(graph)]).toEqual([2, 3]);
  });
});

describe("withStepField", () => {
  it("adds an optional step field that every provider sees, including Claude Code", () => {
    const tool = withStepField(createBashTool(), {
      redactor: { redact: (text) => text },
      onChange: () => undefined,
    });
    const schema = tool.parameters as {
      properties: Record<string, unknown>;
      required?: string[];
    };
    expect(schema.properties).toHaveProperty("step");
    expect(schema.required ?? []).not.toContain("step");
    const { manifest } = prepareTools([tool]);
    expect(manifest[0]?.inputSchema).toMatchObject({
      properties: { step: { type: "string" } },
    });
  });
});
