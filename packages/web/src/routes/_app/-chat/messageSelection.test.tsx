import { setupI18n } from "@lingui/core";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { MessageDto } from "@/definitions/message.defn";

import { clearChatSession } from "./chatSession";
import {
  type MessageSelection,
  selectionText,
  useMessageSelection,
} from "./messageSelection";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function message(
  id: string,
  author: MessageDto["author"],
  text: string,
  createdAt: string,
  files: MessageDto["files"] = [],
): MessageDto {
  return {
    id,
    author,
    level: "normal",
    text,
    threadId: null,
    clientKey: null,
    files,
    linkCard: null,
    replyTo: null,
    createdAt: new Date(createdAt),
    readAt: null,
    editedAt: null,
  };
}

describe("selectionText", () => {
  it("lists the messages in order, each with an author and time line", () => {
    const format = new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "short",
    });
    const first = message(
      "0198f2a0-0000-7000-8000-000000000001",
      "user",
      "Dinner at 7?",
      "2026-11-05T09:30:00",
    );
    const second = message(
      "0198f2a0-0000-7000-8000-000000000002",
      "assistant",
      "Booked.\nTable for two.",
      "2026-11-05T09:31:00",
      [
        {
          id: "0198f2a0-0000-7000-8000-0000000000f1",
          name: "receipt.pdf",
          size: 10,
          mediaType: "application/pdf",
          width: null,
          height: null,
        },
      ],
    );

    expect(selectionText(i18n, [second, first])).toBe(
      [
        `You, ${format.format(first.createdAt)}`,
        "Dinner at 7?",
        "",
        `Assistant, ${format.format(second.createdAt)}`,
        "Booked.\nTable for two.",
        "Attachment: receipt.pdf",
      ].join("\n"),
    );
  });
});

describe("useMessageSelection", () => {
  afterEach(() => {
    clearChatSession();
  });

  function renderSelection(initialShown?: string[]) {
    const current: {
      selection?: MessageSelection;
      setShown?: (ids: string[]) => void;
    } = {};
    function Probe() {
      const [shown, setShown] = useState(initialShown);
      const selection = useMessageSelection("main", shown);
      useEffect(() => {
        current.selection = selection;
        current.setShown = setShown;
      }, [selection]);
      return <p>{[...selection.selected].join(",")}</p>;
    }
    const router = createRouter({
      routeTree: createRootRoute({ component: Probe }),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    render(
      <ComponentTestingProvider>
        <RouterProvider router={router} />
      </ComponentTestingProvider>,
    );
    function selection(): MessageSelection {
      if (current.selection === undefined) throw new Error("not rendered");
      return current.selection;
    }
    function setShown(ids: string[]) {
      act(() => {
        current.setShown?.(ids);
      });
    }
    return { router, selection, setShown };
  }

  it("toggles messages and leaves when the last one is deselected", async () => {
    const { router, selection } = renderSelection();
    await screen.findByRole("paragraph");

    act(() => {
      selection().start("a");
    });
    await expect.poll(() => router.history.length).toBe(2);
    act(() => {
      selection().toggle("b");
    });
    expect([...selection().selected]).toEqual(["a", "b"]);
    act(() => {
      selection().toggle("a");
    });
    expect(selection().active).toBe(true);

    act(() => {
      selection().toggle("b");
    });

    await expect.poll(() => selection().active).toBe(false);
    expect(router.history.location.state).not.toHaveProperty(
      "messageSelection",
    );
  });

  it("leaves on history back", async () => {
    const { router, selection } = renderSelection();
    await screen.findByRole("paragraph");
    act(() => {
      selection().start("a");
    });
    await expect.poll(() => router.history.length).toBe(2);

    act(() => {
      router.history.back();
    });

    await expect.poll(() => selection().active).toBe(false);
  });

  it("leaves on Escape", async () => {
    const { router, selection } = renderSelection();
    await screen.findByRole("paragraph");
    act(() => {
      selection().start("a");
    });
    await expect.poll(() => router.history.length).toBe(2);

    fireEvent.keyDown(document.body, { key: "Escape" });

    await expect.poll(() => selection().active).toBe(false);
    expect(router.history.location.state).not.toHaveProperty(
      "messageSelection",
    );
  });

  it("leaves on Cancel when an older history entry has a selection marker", async () => {
    const { router, selection } = renderSelection();
    await screen.findByRole("paragraph");
    act(() => {
      selection().start("a");
    });
    await expect.poll(() => router.history.length).toBe(2);
    act(() => {
      selection().start("b");
    });
    await expect.poll(() => router.history.length).toBe(3);

    act(() => {
      selection().leave();
    });

    await expect.poll(() => selection().active).toBe(false);
    expect(router.history.location.state).toHaveProperty("messageSelection");
    act(() => {
      selection().start("c");
    });
    await expect
      .poll(() => router.history.location.state)
      .toHaveProperty("messageSelection");

    act(() => {
      router.history.back();
    });

    await expect.poll(() => selection().active).toBe(false);
  });

  it("drops messages that leave the pane and leaves when none is left", async () => {
    const { router, selection, setShown } = renderSelection(["a", "b", "c"]);
    await screen.findByRole("paragraph");
    act(() => {
      selection().start("a");
    });
    await expect.poll(() => router.history.length).toBe(2);
    act(() => {
      selection().toggle("b");
    });

    setShown(["a", "c"]);
    await expect.poll(() => [...selection().selected]).toEqual(["a"]);

    setShown(["c"]);
    await expect.poll(() => selection().active).toBe(false);
  });
});
