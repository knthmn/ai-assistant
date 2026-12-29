import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { MessageDto, MessageQuoteDto } from "@/definitions/message.defn";

import { MessageBubble, PendingBubble } from "./MessageBubble";

const THREAD_ID = "0198f2a0-0000-7000-8000-0000000000cc";

const quote: MessageQuoteDto = {
  id: "0198f2a0-0000-7000-8000-0000000000a1",
  author: "assistant",
  excerpt: "Dinner at 7?",
  threadId: THREAD_ID,
  file: null,
};

const reply: MessageDto = {
  id: "0198f2a0-0000-7000-8000-0000000000aa",
  author: "user",
  level: "normal",
  text: "Yes",
  threadId: null,
  clientKey: null,
  files: [],
  linkCard: null,
  replyTo: quote,
  createdAt: new Date(0),
  readAt: null,
  editedAt: null,
};

function renderInRouter(element: ReactNode) {
  const root = createRootRoute({ component: () => element });
  const home = createRoute({ getParentRoute: () => root, path: "/" });
  const thread = createRoute({
    getParentRoute: () => root,
    path: "threads/$threadId",
  });
  const router = createRouter({
    routeTree: root.addChildren([home, thread]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <ComponentTestingProvider>
      <RouterProvider router={router} />
    </ComponentTestingProvider>,
  );
  return router;
}

describe("MessageQuote", () => {
  it("shows the quote above the text and links to the original in its thread", async () => {
    const router = renderInRouter(<MessageBubble message={reply} />);

    const link = await screen.findByRole("link", {
      name: "In reply to the assistant: Dinner at 7?",
    });
    expect(link).toHaveAttribute(
      "href",
      `/threads/${THREAD_ID}?message=${quote.id}`,
    );
    expect(
      link.compareDocumentPosition(screen.getByText("Yes")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(link);

    await expect
      .poll(() => router.state.location.href)
      .toBe(`/threads/${THREAD_ID}?message=${quote.id}`);
  });

  it("shows the thumbnail and name of an image without text", async () => {
    renderInRouter(
      <MessageBubble
        message={{
          ...reply,
          author: "assistant",
          replyTo: {
            ...quote,
            author: "user",
            excerpt: "",
            threadId: null,
            file: {
              id: "0198f2a0-0000-7000-8000-0000000000f1",
              name: "photo.png",
              size: 10,
              mediaType: "image/png",
              width: null,
              height: null,
            },
          },
        }}
      />,
    );

    const link = await screen.findByRole("link", {
      name: "In reply to you: photo.png",
    });
    expect(link).toHaveAttribute("href", `/?message=${quote.id}`);
    expect(link.querySelector("img")).toHaveAttribute(
      "src",
      "/api/files/0198f2a0-0000-7000-8000-0000000000f1/thumbnail",
    );
  });

  it("shows the quote on a pending message", async () => {
    renderInRouter(
      <PendingBubble
        message={{
          clientKey: "pending",
          thread: "main",
          text: "Yes",
          files: [],
          replyTo: quote,
          state: "sending",
        }}
        onRetry={() => undefined}
        onEdit={() => undefined}
        onDiscard={() => undefined}
      />,
    );

    expect(
      await screen.findByRole("link", {
        name: "In reply to the assistant: Dinner at 7?",
      }),
    ).toBeInTheDocument();
  });
});
