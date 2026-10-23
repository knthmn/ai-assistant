import { Trans, useLingui } from "@lingui/react/macro";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useMatch, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { orpc } from "@/lib/orpc";
import { clearShownNotifications } from "@/lib/push";

import { Composer } from "./Composer";
import { FileDropZone } from "./FileDropZone";
import { ModelNotice } from "./ModelNotice";
import { Thread } from "./Thread";
import { focusStep, threadMessages, visiblePending } from "./threadData";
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
  const { t } = useLingui();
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
  const focusMessageId = useMatch({
    from: "/_app/",
    shouldThrow: false,
    select: (match) => match.search.message,
  });
  const navigate = useNavigate();
  const clearFocus = useCallback(() => {
    void navigate({ to: "/", search: {}, replace: true });
  }, [navigate]);
  const step =
    focusMessageId === undefined || !loaded
      ? undefined
      : focusStep({
          target: focusMessageId,
          messages,
          hasOlder: hasNextPage,
          loadingOlder: isFetchingNextPage,
          olderFailed: thread.isFetchNextPageError,
        });

  useEffect(() => {
    if (step === "giveUp") {
      toast.error(t`Could not find the message from the notification.`);
      clearFocus();
    } else if (step === "loadOlder") {
      void fetchNextPage();
    }
  }, [step, clearFocus, fetchNextPage, t]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    function clear() {
      if (document.visibilityState === "visible") {
        void clearShownNotifications().catch(() => undefined);
      }
    }
    clear();
    document.addEventListener("visibilitychange", clear);
    return () => {
      document.removeEventListener("visibilitychange", clear);
    };
  }, []);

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
          focusMessageId={step === "show" ? focusMessageId : undefined}
          onMessageFocused={clearFocus}
        />
      )}
      <ModelNotice />
      <Composer
        ref={composerRef}
        onSend={send}
        canSend={loaded}
        attachments={attachments}
      />
    </FileDropZone>
  );
}
