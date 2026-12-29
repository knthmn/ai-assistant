import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { clearChatSession } from "../-chat/chatSession";
import { threadsOptions } from "../-chat/chatView";
import { ThreadNav } from "./ThreadNav";

const thread: ThreadSummaryDto = {
  id: "0198f2a0-0000-7000-8000-0000000000aa",
  title: "Trip to Kyoto",
  createdAt: new Date(0),
  archivedAt: null,
  messageCount: 1,
  firstMessageId: null,
  lastMessageId: null,
  lastMessageAt: null,
  readUpToId: null,
  unread: false,
};

function renderNav(queryClient: QueryClient) {
  const router = createRouter({
    routeTree: createRootRoute({ component: ThreadNav }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
}

describe("ThreadNav without a stream event", () => {
  afterEach(() => {
    clearChatSession();
  });

  it("lists the threads that the query loaded", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(threadsOptions.queryKey, [thread]);
    renderNav(queryClient);

    expect(
      await screen.findByRole("link", { name: "Trip to Kyoto" }),
    ).toBeInTheDocument();
  });

  it("offers to try again when the threads did not load", async () => {
    const queryClient = new QueryClient();
    await queryClient
      .query({
        ...threadsOptions,
        queryFn: () => Promise.reject(new Error("offline")),
        retry: false,
      })
      .catch(() => undefined);
    renderNav(queryClient);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load the threads.",
    );
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
  });
});
