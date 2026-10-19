import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { client, orpc } from "@/lib/orpc";

import { Composer } from "./-chat/Composer";
import { Thread } from "./-chat/Thread";
import { threadMessages, visiblePending } from "./-chat/threadData";
import { useChatStream } from "./-chat/useChatStream";
import {
  type PendingMessage,
  usePendingMessages,
} from "./-chat/usePendingMessages";

export const Route = createFileRoute("/")({
  component: ChatPage,
});

const threadOptions = orpc.chat.list.infiniteOptions({
  input: (before: string | undefined) => ({ before }),
  initialPageParam: undefined,
  getNextPageParam: (page) =>
    page.hasMore ? page.messages.at(-1)?.id : undefined,
  staleTime: Number.POSITIVE_INFINITY,
  refetchOnWindowFocus: false,
});

function ChatPage() {
  const thread = useInfiniteQuery(threadOptions);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [signingOut, setSigningOut] = useState(false);
  const { t } = useLingui();
  const { pending, send, retry, discard } = usePendingMessages(
    threadOptions.queryKey,
  );
  const loaded = thread.data !== undefined;
  const { working, failedMessageId } = useChatStream({
    queryKey: threadOptions.queryKey,
    after: thread.data?.pages[0]?.messages[0]?.id,
    enabled: loaded,
  });
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = thread;
  const loadOlder = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const messages = threadMessages(thread.data);

  async function signOut() {
    setSigningOut(true);
    try {
      await client.auth.signOut();
      window.location.assign("/login");
    } catch (error) {
      if (error instanceof ORPCError && error.code === "UNAUTHORIZED") {
        window.location.assign("/login");
        return;
      }
      setSigningOut(false);
      toast.error(t`Could not sign out. Try again.`);
    }
  }

  function focusComposer() {
    composerRef.current?.focus();
  }

  return (
    <main className="flex h-dvh flex-col">
      <header className="border-b px-4 py-2">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
          <h1 className="font-semibold">
            <Trans>AI Assistant</Trans>
          </h1>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            isPending={signingOut}
            onClick={() => void signOut()}
          >
            <Trans>Sign out</Trans>
          </Button>
        </div>
      </header>
      {!loaded && (
        <div
          role="status"
          className="flex flex-1 flex-col items-center gap-3 py-12"
        >
          {thread.isError && !thread.isFetching ? (
            <>
              <p className="text-destructive">
                <Trans>Could not load the messages.</Trans>
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  focusComposer();
                  void thread.refetch();
                }}
              >
                <Trans>Try again</Trans>
              </Button>
            </>
          ) : (
            <p className="text-muted-foreground">
              <Trans>Loading messages…</Trans>
            </p>
          )}
        </div>
      )}
      {loaded && (
        <Thread
          messages={messages}
          pending={visiblePending(messages, pending)}
          working={working}
          replyFailed={failedMessageId !== undefined}
          hasOlder={hasNextPage}
          olderFailed={thread.isFetchNextPageError}
          loadingOlder={isFetchingNextPage}
          onLoadOlder={loadOlder}
          onRetry={(entry: PendingMessage) => {
            retry(entry);
            focusComposer();
          }}
          onDiscard={(entry: PendingMessage) => {
            discard(entry);
            focusComposer();
          }}
          onJumpToLatest={focusComposer}
        />
      )}
      <Composer ref={composerRef} onSend={send} canSend={loaded} />
    </main>
  );
}
