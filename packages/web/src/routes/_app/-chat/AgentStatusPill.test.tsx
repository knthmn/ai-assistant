import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { AgentStatus } from "@/definitions/message.defn";

import { AgentStatusPill } from "./AgentStatusPill";
import { StreamContext } from "./streamContext";

function renderPill(
  status: AgentStatus,
  compact = false,
  live = true,
  assistantOnly = false,
) {
  return render(
    <ComponentTestingProvider>
      <StreamContext
        value={{
          status,
          agents: [],
          mainUnread: false,
          mainReadUpToId: undefined,
          readFresh: false,
          failedMessageId: undefined,
        }}
      >
        <AgentStatusPill
          compact={compact}
          live={live}
          assistantOnly={assistantOnly}
        />
      </StreamContext>
    </ComponentTestingProvider>,
  );
}

describe("AgentStatusPill", () => {
  it("shows nothing while the agent is idle", () => {
    renderPill({ working: false, agents: 0 });

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("shows the assistant and its agents", () => {
    renderPill({ working: true, agents: 2 });

    expect(screen.getByRole("status")).toHaveTextContent("Working · 2 agents");
  });

  it("shows working agents while the assistant waits", () => {
    renderPill({ working: false, agents: 1 });

    expect(screen.getByRole("status")).toHaveTextContent("1 agent working");
  });

  it("shows the count in compact form with the full text for screen readers", () => {
    const { container } = renderPill({ working: true, agents: 3 }, true, false);

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Working · 3 agents")).toHaveClass("sr-only");
    expect(container.textContent).toBe("3Working · 3 agents");
  });

  it("shows only the assistant's own work in a thread header", () => {
    const { container } = renderPill(
      { working: true, agents: 3 },
      true,
      false,
      true,
    );

    expect(container.textContent).toBe("Working");
  });

  it("shows nothing in a thread header while only agents work", () => {
    const { container } = renderPill(
      { working: false, agents: 3 },
      true,
      false,
      true,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
