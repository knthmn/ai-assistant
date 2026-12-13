import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { AgentLiveStatusDto } from "@/definitions/agentStatus.defn";
import type { AgentStatus } from "@/definitions/message.defn";

import { ThreadLiveStatus } from "./AgentLiveStatus";
import { AgentStatusPill } from "./AgentStatusPill";
import { StreamContext } from "./streamContext";

const TRIP = "00000000-0000-7000-8000-000000000001";

function agent(change: Partial<AgentLiveStatusDto>): AgentLiveStatusDto {
  return {
    name: "flights",
    threadId: TRIP,
    title: "Comparing flights to Tokyo",
    steps: [],
    detail: null,
    startedAt: new Date(0),
    stepStartedAt: new Date(0),
    ...change,
  };
}

function renderWith(
  agents: AgentLiveStatusDto[],
  children: ReactNode,
  status: AgentStatus = { working: false, agents: 0 },
) {
  return render(
    <ComponentTestingProvider>
      <StreamContext
        value={{
          status,
          agents,
          mainUnread: false,
          mainReadUpToId: undefined,
          readFresh: false,
          failedMessageId: undefined,
        }}
      >
        {children}
      </StreamContext>
    </ComponentTestingProvider>,
  );
}

describe("ThreadLiveStatus", () => {
  it("shows the title, two earlier steps and the current step with its detail", () => {
    renderWith(
      [
        agent({
          steps: [
            "Searching flight sites",
            "Checking prices",
            "Comparing baggage rules",
          ],
          detail: {
            kind: "fetch",
            count: 3,
            domains: ["east.example", "west.example"],
            name: null,
          },
        }),
        agent({ name: "other", threadId: null, title: "Elsewhere" }),
      ],
      <ThreadLiveStatus threadId={TRIP} />,
    );

    const region = screen.getByRole("region", {
      name: "Agents working in this thread",
    });
    expect(within(region).getAllByRole("listitem")).toHaveLength(1);
    expect(region).toHaveTextContent("Comparing flights to Tokyo");
    expect(region).toHaveTextContent("Searching flight sites");
    expect(region).toHaveTextContent(
      "Comparing baggage rules · Reading 3 pages: east.example, west.example",
    );
    expect(region).not.toHaveTextContent("Elsewhere");
  });

  it("shows the detail of an agent without a step", () => {
    renderWith(
      [
        agent({
          detail: { kind: "command", count: 1, domains: [], name: null },
        }),
      ],
      <ThreadLiveStatus threadId={TRIP} />,
    );

    expect(screen.getByRole("region")).toHaveTextContent(
      "Comparing flights to TokyoRunning a command",
    );
  });

  it("shows only the current step of each agent when several work", () => {
    renderWith(
      [
        agent({ steps: ["Old step", "Current flights step"] }),
        agent({
          name: "hotels",
          title: "Finding hotels",
          steps: ["Searching"],
        }),
      ],
      <ThreadLiveStatus threadId={TRIP} />,
    );

    const region = screen.getByRole("region");
    expect(within(region).getAllByRole("listitem")).toHaveLength(2);
    expect(region).not.toHaveTextContent("Old step");
    expect(region).toHaveTextContent("Current flights step");
  });

  it("shows nothing without working agents", () => {
    renderWith([], <ThreadLiveStatus threadId={TRIP} />);

    expect(screen.queryByRole("region")).toBeNull();
  });
});

describe("AgentStatusPill details", () => {
  it("lists the assistant's work and the agents without a thread", async () => {
    renderWith(
      [
        agent({ name: "mail", threadId: null, title: "Triaging new email" }),
        agent({}),
      ],
      <AgentStatusPill details />,
      { working: true, agents: 1 },
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Working · 1 agent, show details",
      }),
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Work in progress",
    });
    expect(dialog).toHaveTextContent("The assistant is working");
    expect(dialog).toHaveTextContent("Triaging new email");
    expect(dialog).not.toHaveTextContent("Comparing flights to Tokyo");
  });
});
