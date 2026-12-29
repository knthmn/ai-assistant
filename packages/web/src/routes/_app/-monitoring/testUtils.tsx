import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { ActivityDto } from "@/definitions/activity.defn";

import { setNavigationState } from "../-chat/chatSession";
import { ActivityConnectionContext } from "./activityConnection";
import type { ActivityConnection } from "./useActivityStream";

export const ARCHIVED_THREAD_ID = "01900002-0000-7000-8000-0000000000b3";

export function showArchivedThread(title: string) {
  setNavigationState({
    mainUnread: false,
    threads: [
      {
        id: ARCHIVED_THREAD_ID,
        title,
        archivedAt: new Date(0),
        createdAt: new Date(0),
        firstMessageId: null,
        lastMessageId: null,
        lastMessageAt: null,
        messageCount: 0,
        unread: false,
        readUpToId: null,
      },
    ],
  });
}

export function activityEntry(
  index: number,
  change: Partial<ActivityDto> = {},
): ActivityDto {
  return {
    id: `019b0000-0000-7000-8000-${String(index).padStart(12, "0")}`,
    level: "info",
    text: `Entry ${String(index)}`,
    threadId: null,
    threadRecorded: false,
    createdAt: new Date(Date.parse("2026-01-03T12:00:00Z") + index * 60_000),
    ...change,
  };
}

export async function renderMonitoring(
  component: () => ReactNode,
  connection: ActivityConnection,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const root = createRootRoute({
    component: () => (
      <ActivityConnectionContext value={connection}>
        <div data-page-body>
          <Outlet />
        </div>
      </ActivityConnectionContext>
    ),
  });
  const page = createRoute({
    getParentRoute: () => root,
    path: "/",
    component,
  });
  const other = createRoute({
    getParentRoute: () => root,
    path: "/other",
    component: () => <p>Other page</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([page, other]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  const view = render(<RouterProvider router={router as never} />, {
    wrapper: ({ children }) => (
      <ComponentTestingProvider>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </ComponentTestingProvider>
    ),
  });
  return { ...view, router, queryClient };
}
