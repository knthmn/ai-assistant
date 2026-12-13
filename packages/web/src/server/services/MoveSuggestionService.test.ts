import { afterEach, describe, expect, it } from "vite-plus/test";

import type { ChatSignal } from "@/server/cradle";
import { MOVE_SUGGESTION_KIND } from "@/server/services/MoveSuggestionService";
import { useTestDependencies } from "@/server/testUtils";

describe("MoveSuggestionService", () => {
  const { getContainer, nukeAppState, agentSubmissions } =
    useTestDependencies();

  afterEach(() => {
    nukeAppState();
    agentSubmissions.length = 0;
  });

  function cradle() {
    return getContainer().cradle;
  }

  function append(text: string, thread = "main") {
    return cradle().message.append({
      author: "user",
      level: "normal",
      text,
      thread,
    });
  }

  function signals() {
    const received: ChatSignal[] = [];
    const unsubscribe = cradle().chatEvents.subscribe("chat", (event) => {
      received.push(event);
    });
    return { received, unsubscribe };
  }

  function texts(thread: string) {
    return cradle()
      .message.list({ thread, limit: 50 })
      .messages.map((message) => message.text)
      .reverse();
  }

  it("moves the messages to a new thread on accept and notifies the assistant", () => {
    const first = append("Tokyo flights?");
    append("Calendar?");
    const second = append("Window seat");
    const suggestion = cradle()
      .moveSuggestion.suggest([first.id, second.id], {
        new: { title: "Tokyo trip" },
      })
      ._unsafeUnwrap().suggestion;

    const moved = cradle().moveSuggestion.accept(suggestion.id)._unsafeUnwrap();

    expect(texts("main")).toEqual(["Calendar?"]);
    expect(moved.to).not.toBeNull();
    expect(cradle().thread.get(moved.to ?? "")?.title).toBe("Tokyo trip");
    expect(texts(moved.to ?? "")).toEqual(["Tokyo flights?", "Window seat"]);
    expect(cradle().moveSuggestion.list()).toEqual([]);
    expect(agentSubmissions).toMatchObject([
      {
        type: "input",
        whenBusy: "followUp",
        requestId: `move-suggestion:${suggestion.id}:accepted`,
        entry: {
          kind: MOVE_SUGGESTION_KIND,
          data: { suggestionId: suggestion.id, outcome: "accepted" },
        },
      },
    ]);
    expect(agentSubmissions[0]?.content).toBe(
      `[notice] The user accepted your move suggestion. 2 messages moved from main to ${moved.to ?? ""} "Tokyo trip". The topic continues there: change the thread of its agents with the agent tool's thread action. Do not send a message about the move.`,
    );
  });

  it("moves to an existing thread", () => {
    const target = cradle().thread.create({ title: "Trip" });
    const message = append("one");
    const { suggestion } = cradle()
      .moveSuggestion.suggest([message.id], target.id)
      ._unsafeUnwrap();

    const moved = cradle().moveSuggestion.accept(suggestion.id)._unsafeUnwrap();

    expect(moved.to).toBe(target.id);
    expect(texts(target.id)).toEqual(["one"]);
  });

  it("keeps the moved messages read after accept", () => {
    const question = append("Tokyo flights?");
    const answer = cradle().message.append({
      author: "assistant",
      level: "normal",
      text: "JAL is cheapest.",
      thread: "main",
    });
    const { suggestion } = cradle()
      .moveSuggestion.suggest([question.id, answer.id], {
        new: { title: "Trip" },
      })
      ._unsafeUnwrap();

    const moved = cradle().moveSuggestion.accept(suggestion.id)._unsafeUnwrap();

    expect(cradle().thread.get(moved.to ?? "")?.unread).toBe(false);
  });

  it("removes a dismissed suggestion and tells the assistant", () => {
    const message = append("one");
    const { suggestion } = cradle()
      .moveSuggestion.suggest([message.id], { new: { title: "A" } })
      ._unsafeUnwrap();

    cradle().moveSuggestion.dismiss(suggestion.id)._unsafeUnwrap();

    expect(texts("main")).toEqual(["one"]);
    expect(cradle().moveSuggestion.list()).toEqual([]);
    expect(agentSubmissions).toHaveLength(1);
    expect(agentSubmissions[0]?.content).toBe(
      `[notice] Your suggestion to move 1 message (${message.id}) from main to a new thread "A" is closed. The user dismissed it. Do not send a message about it.`,
    );
  });

  it("reports a suggestion that is gone", () => {
    const missing = "0198f2a0-0000-7000-8000-000000000000";

    expect(cradle().moveSuggestion.accept(missing)._unsafeUnwrapErr()).toEqual({
      type: "SUGGESTION_NOT_FOUND",
    });
    expect(cradle().moveSuggestion.dismiss(missing)._unsafeUnwrapErr()).toEqual(
      { type: "SUGGESTION_NOT_FOUND" },
    );
    expect(agentSubmissions).toEqual([]);
  });

  it("keeps one suggestion per thread", () => {
    const thread = cradle().thread.create({ title: "T" });
    const inMain = append("main");
    const inThread = append("thread", thread.id);
    const later = append("later");
    cradle().moveSuggestion.suggest([inMain.id], { new: { title: "A" } });
    cradle().moveSuggestion.suggest([inThread.id], "main");

    const replaced = cradle()
      .moveSuggestion.suggest([later.id], { new: { title: "B" } })
      ._unsafeUnwrap();

    expect(replaced.replaced).toBe(true);
    expect(
      cradle()
        .moveSuggestion.list()
        .map((entry) => [entry.thread, entry.messageIds]),
    ).toEqual(
      expect.arrayContaining([
        ["main", [later.id]],
        [thread.id, [inThread.id]],
      ]),
    );
    expect(cradle().moveSuggestion.list()).toHaveLength(2);
  });

  it("drops suggestions whose messages moved and notifies only when asked", () => {
    const first = append("one");
    const second = append("two");
    const { suggestion } = cradle()
      .moveSuggestion.suggest([first.id, second.id], { new: { title: "A" } })
      ._unsafeUnwrap();

    cradle().moveSuggestion.dropMoved([second.id], { notify: true });

    expect(cradle().moveSuggestion.list()).toEqual([]);
    expect(agentSubmissions).toMatchObject([
      { requestId: `move-suggestion:${suggestion.id}:dropped` },
    ]);
    expect(agentSubmissions[0]?.content).toContain("No reply is needed.");

    const again = cradle()
      .moveSuggestion.suggest([first.id], { new: { title: "B" } })
      ._unsafeUnwrap().suggestion;
    cradle().moveSuggestion.dropMoved([first.id], { notify: false });
    expect(cradle().moveSuggestion.list()).toEqual([]);
    expect(agentSubmissions.map((entry) => entry.requestId)).not.toContain(
      `move-suggestion:${again.id}:dropped`,
    );
  });

  it("publishes a signal on each change", () => {
    const message = append("one");
    const { received, unsubscribe } = signals();

    const { suggestion } = cradle()
      .moveSuggestion.suggest([message.id], { new: { title: "A" } })
      ._unsafeUnwrap();
    cradle().moveSuggestion.withdraw("main");
    cradle().moveSuggestion.withdraw("main");
    cradle().moveSuggestion.dismiss(suggestion.id);
    unsubscribe();

    expect(
      received.filter((event) => event.type === "suggestions"),
    ).toHaveLength(2);
  });
});
