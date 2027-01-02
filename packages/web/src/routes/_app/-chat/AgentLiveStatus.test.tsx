import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { AgentLiveStatusDto } from "@/definitions/agentStatus.defn";
import { MAIN_THREAD, type ThreadRef } from "@/definitions/thread.defn";

import {
  ChatLiveStatus,
  LiveStatusLostAlert,
  ThreadMark,
  useWorkingThreads,
} from "./AgentLiveStatus";
import {
  clearLiveStatus,
  liveStatusConnecting,
  LOST_AFTER_MS,
  receiveLiveStatus,
  STOPPED_SHOWN_MS,
} from "./liveStatusStore";

const THREAD = "01900002-0000-7000-8000-0000000000b3";
const OTHER = "01900002-0000-7000-8000-0000000000b4";

function agent(change: Partial<AgentLiveStatusDto> = {}): AgentLiveStatusDto {
  return {
    id: change.name ?? "flights",
    name: "flights",
    chat: THREAD,
    title: "Comparing flights",
    step: "Checking prices",
    detail: {
      kind: "fetch",
      count: 2,
      domains: ["fares.example"],
      name: null,
    },
    startedAt: new Date(0),
    reporting: false,
    ...change,
  };
}

function receive(
  agents: AgentLiveStatusDto[] | null,
  assistantChats: ThreadRef[] = [],
) {
  act(() => {
    receiveLiveStatus({
      working: assistantChats.length > 0,
      assistantChats,
      agents,
    });
  });
}

function pass(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function Threads() {
  return <output>{[...useWorkingThreads()].join(" ")}</output>;
}

function renderChat(
  chat: ThreadRef | undefined = THREAD,
  userMessageAt?: Date,
) {
  return render(
    <ComponentTestingProvider>
      <ChatLiveStatus chat={chat} lastUserMessageAt={userMessageAt} />
      <LiveStatusLostAlert />
      <Threads />
    </ComponentTestingProvider>,
  );
}

const section = () => screen.queryByRole("region", { name: "Working now" });

describe("ChatLiveStatus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    clearLiveStatus();
    vi.useRealTimers();
  });

  it("shows the title, step and detail of the agents of the thread", () => {
    renderChat();
    receive([agent(), agent({ name: "mail", chat: OTHER, title: "Mail" })]);

    expect(section()).toHaveTextContent(
      "Comparing flightsChecking pricesReading 2 pages: fares.example",
    );
    expect(section()).not.toHaveTextContent("Mail");
    expect(screen.getByRole("listitem")).toBeInTheDocument();
  });

  it("shows the detail without a step, and Working without either", () => {
    renderChat();
    receive([agent({ step: null })]);
    expect(section()).toHaveTextContent(
      "Comparing flightsReading 2 pages: fares.example",
    );

    receive([agent({ step: null, detail: null })]);
    expect(section()).toHaveTextContent("Comparing flightsWorking");
  });

  it("shows the agents of main in the main chat, without a thread mark", () => {
    renderChat(MAIN_THREAD);
    receive([agent({ chat: MAIN_THREAD }), agent({ name: "mail" })]);

    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(section()).toHaveTextContent("Comparing flights");
    expect(screen.getByRole("status")).toHaveTextContent(THREAD);
    expect(screen.getByRole("status")).not.toHaveTextContent(MAIN_THREAD);
  });

  it("shows agents without a chat in no chat", () => {
    renderChat(MAIN_THREAD);
    receive([agent({ chat: null })]);

    expect(section()).toBeNull();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("keeps a stopped agent for a moment", () => {
    renderChat();
    receive([agent()]);
    receive([]);

    expect(section()).toHaveTextContent("Comparing flightsNo longer working");
    pass(STOPPED_SHOWN_MS - 1);
    expect(section()).not.toBeNull();
    pass(1);
    expect(section()).toBeNull();
  });

  it("keeps a stopped agent while the pointer is on the list", () => {
    renderChat();
    receive([agent()]);
    fireEvent.pointerEnter(screen.getByRole("list"));
    receive([]);

    pass(STOPPED_SHOWN_MS * 3);
    expect(section()).not.toBeNull();
    fireEvent.pointerLeave(screen.getByRole("list"));
    pass(0);
    expect(section()).toBeNull();
  });

  it("replaces a stopped agent that starts again", () => {
    renderChat();
    receive([agent()]);
    receive([]);
    receive([agent({ step: "Booking" })]);

    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(section()).toHaveTextContent("Booking");
    pass(STOPPED_SHOWN_MS);
    expect(section()).toHaveTextContent("Booking");
  });

  it("drops an agent that moves to another thread without a message", () => {
    renderChat();
    receive([agent()]);
    receive([agent({ chat: OTHER })]);

    expect(section()).toBeNull();
    expect(screen.queryByText(/No longer working/u)).toBeNull();
  });

  it("drops agents that ended while the connection was away", () => {
    renderChat();
    receive([agent()]);
    act(() => {
      liveStatusConnecting({ missed: true });
    });
    receive([]);

    expect(section()).toBeNull();
  });

  it("keeps the agents quietly while a restarted server reads them", () => {
    const { container } = renderChat();
    receive([agent()]);
    act(() => {
      liveStatusConnecting({ missed: true });
    });
    receive(null);
    expect(section()).toHaveTextContent("Comparing flights");
    receive([agent()]);

    expect(container.querySelector("[aria-live]")).toBeEmptyDOMElement();
    receive(null);
    receive([]);
    expect(section()).toBeNull();
  });

  it("says when the connection is lost and hides the rings", () => {
    renderChat();
    receive([agent()]);
    expect(screen.getByRole("status")).toHaveTextContent(THREAD);
    act(() => {
      liveStatusConnecting({ missed: true });
    });
    pass(LOST_AFTER_MS);

    expect(
      screen.getByText(/^Not connected\. Last updated .+\.$/u),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    receive([agent()]);
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
    expect(screen.getByRole("listitem")).toBeInTheDocument();
  });

  it("says that a result is on its way until the agent leaves", () => {
    const { container } = renderChat();
    const live = container.querySelector("[aria-live]");
    receive([agent()]);
    receive([agent({ step: null, detail: null, reporting: true })]);

    expect(section()).toHaveTextContent("Comparing flightsResult on its way");
    expect(live).toHaveTextContent("Result on its way: Comparing flights");
    expect(screen.getByRole("status")).toHaveTextContent(THREAD);
    pass(STOPPED_SHOWN_MS * 3);
    expect(section()).toHaveTextContent("Result on its way");

    receive([]);
    expect(section()).toBeNull();
    expect(screen.queryByText(/No longer working/u)).toBeNull();
  });

  it("keeps a waiting result apart from the agent's new work", () => {
    renderChat();
    const waiting = agent({ id: "flights:1", reporting: true });
    const next = agent({ chat: OTHER, title: "Comparing trains" });
    receive([agent()]);
    receive([next, waiting]);
    expect(section()).toHaveTextContent("Comparing flightsResult on its way");
    expect(screen.getByRole("status")).toHaveTextContent(`${OTHER} ${THREAD}`);

    receive([agent({ title: "Booking" }), waiting]);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    receive([waiting]);
    expect(section()).toHaveTextContent("BookingNo longer working");
    expect(section()).toHaveTextContent("Result on its way");
  });

  it.each([MAIN_THREAD, THREAD])(
    "says when the connection is lost in the idle chat %s",
    (chat) => {
      renderChat(chat);
      receive([]);
      expect(screen.getByRole("alert")).toBeEmptyDOMElement();
      act(() => {
        liveStatusConnecting({ missed: true });
      });
      pass(LOST_AFTER_MS);

      expect(screen.getByRole("alert")).toHaveTextContent("Not connected.");
      expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
      receive([]);
      expect(screen.getByRole("alert")).toBeEmptyDOMElement();
    },
  );

  it("shows the assistant only in the chats it works for", () => {
    renderChat();
    receive([], [OTHER]);
    expect(section()).toBeNull();
    receive([], [THREAD, OTHER]);
    expect(section()).toHaveTextContent("Assistant is working…");
    receive([], [OTHER]);
    expect(section()).toBeNull();
  });

  it("hides the assistant while an agent row shows", () => {
    renderChat(THREAD, new Date(0));
    receive([agent({ startedAt: new Date(1000) })], [THREAD]);
    expect(section()).toHaveTextContent("Comparing flights");
    expect(section()).not.toHaveTextContent("Assistant is working…");

    receive([], [THREAD]);
    expect(section()).toHaveTextContent("Assistant is working…");
  });

  it("shows the assistant next to an agent for a newer user message", () => {
    renderChat(THREAD, new Date(2000));
    receive([agent({ startedAt: new Date(1000) })], [THREAD]);

    expect(section()).toHaveTextContent("Comparing flights");
    expect(section()).toHaveTextContent("Assistant is working…");
  });

  it("announces a start and a stop, but not a new step", () => {
    const { container } = renderChat();
    const live = container.querySelector("[aria-live]");
    receive([]);
    receive([agent()]);
    expect(live).toHaveTextContent("Working: Comparing flights");
    receive([agent({ step: "Booking" })]);
    expect(live).toHaveTextContent("Working: Comparing flights");
    receive([]);
    expect(live).toHaveTextContent("No longer working: Comparing flights");
  });
});

describe("ThreadMark", () => {
  it.each([
    [true, true, "Working, unread"],
    [true, false, "Working"],
    [false, true, "Unread"],
  ])("names working %s and unread %s", (working, unread, name) => {
    render(
      <ComponentTestingProvider>
        <ThreadMark working={working} unread={unread} />
      </ComponentTestingProvider>,
    );

    expect(screen.getByRole("img", { name })).toBeInTheDocument();
  });

  it("has no name for an idle, read thread", () => {
    render(
      <ComponentTestingProvider>
        <ThreadMark working={false} unread={false} />
      </ComponentTestingProvider>,
    );

    expect(screen.queryByRole("img")).toBeNull();
  });
});
