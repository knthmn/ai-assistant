import { Trans } from "@lingui/react/macro";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useCallback, useRef } from "react";

import { Button } from "@/components/ui/button";
import { orpc } from "@/lib/orpc";

import { Composer } from "./Composer";
import { FileDropZone } from "./FileDropZone";
import { Thread } from "./Thread";
import { threadMessages, visiblePending } from "./threadData";
import { useAttachments } from "./useAttachments";
import { useChatStream } from "./useChatStream";
import { type PendingMessage, usePendingMessages } from "./usePendingMessages";

const threadOptions = orpc.chat.list.infiniteOptions({
  input: (before: string | undefined) => ({ before }),
  initialPageParam: undefined,
  getNextPageParam: (page) =>
    page.hasMore ? page.messages.at(-1)?.id : undefined,
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
  refetchOnWindowFocus: false,
});

export function ChatPage() {
  const thread = useInfiniteQuery(threadOptions);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const { pending, send, retry, discard } = usePendingMessages(
    threadOptions.queryKey,
  );
  const attachments = useAttachments();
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

  function focusComposer() {
    composerRef.current?.focus();
  }

  return (
    <FileDropZone
      className="flex h-full flex-col"
      onFiles={(files) => {
        attachments.add(files);
        focusComposer();
      }}
    >
      <h1 tabIndex={-1} className="sr-only">
        <Trans>Chat</Trans>
      </h1>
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
      <Composer
        ref={composerRef}
        onSend={send}
        canSend={loaded}
        attachments={attachments}
      />
    </FileDropZone>
  );
}
