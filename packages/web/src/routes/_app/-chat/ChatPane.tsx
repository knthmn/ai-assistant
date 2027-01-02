import { useLingui as useLinguiContext } from "@lingui/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError, ORPCError } from "@orpc/client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { cn } from "cn";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { LoadState } from "@/components/layout/status";
import { Badge } from "@/components/ui/badge";
import { textLinkClass } from "@/components/ui/text-link";
import type { MessageDto } from "@/definitions/message.defn";
import {
  MAIN_THREAD,
  MOVE_MESSAGES_MAX,
  type ThreadTarget,
  threadRefOf,
} from "@/definitions/thread.defn";
import { canShareText, isShareCancel, shareText } from "@/lib/fileActions";
import { client, orpc } from "@/lib/orpc";

import { useChatCovered } from "../-browser/browserPanelState";
import {
  ThreadSwitcher,
  useTitleSwitchesThreads,
} from "../-frame/ThreadSwitcher";
import { ChatActions } from "./ChatActions";
import { CHAT_HEADER_CLASS, CHAT_SHEET_CLASS } from "./chatFrame";
import { useChatSearch } from "./chatSearch";
import {
  ChatSearchBar,
  ChatSearchButton,
  type OlderMatches,
} from "./ChatSearchBar";
import {
  bottomInsets,
  focusComposerAfterNavigation,
  setMainSearchOpen,
  startReply,
  useUnavailableThread,
} from "./chatSession";
import {
  type ChatView,
  messagesOptions,
  threadLocation,
  threadsOptions,
  viewKey,
  viewRef,
} from "./chatView";
import { Composer } from "./Composer";
import { EditableTitle } from "./EditableTitle";
import { FileDropZone } from "./FileDropZone";
import { messageFocusTarget } from "./messageFocus";
import { MessageInfoDialog } from "./MessageInfoDialog";
import { MessageList } from "./MessageList";
import { selectionText, useMessageSelection } from "./messageSelection";
import { ModelNotice } from "./ModelNotice";
import { MoveDialog } from "./MoveDialog";
import { PanelHeader } from "./PanelHeader";
import { SelectionBar } from "./SelectionBar";
import { useStreamState } from "./streamContext";
import { ThreadActions } from "./ThreadActions";
import {
  focusLocation,
  focusStep,
  threadMessages,
  visiblePending,
} from "./threadData";
import { ThreadTitle } from "./ThreadTitle";
import { useAttachments } from "./useAttachments";
import { usePageVisible } from "./usePageVisible";
import { type PendingMessage, usePendingMessages } from "./usePendingMessages";
import { useUnreadDivider } from "./useUnreadDivider";

export function ChatPane({
  view,
  focusMessageId,
  hidden = false,
}: {
  view: ChatView;
  focusMessageId?: string | undefined;
  hidden?: boolean;
}) {
  const { t } = useLingui();
  const { i18n } = useLinguiContext();
  const navigate = useNavigate();
  const router = useRouter();
  const chatKey = viewKey(view);
  const currentRef = viewRef(view);
  const tabVisible = usePageVisible();
  const covered = useChatCovered();
  const pageVisible = tabVisible && !covered;
  const titleSwitches = useTitleSwitchesThreads(false);
  const [renaming, setRenaming] = useState(false);
  const actionsRef = useRef<HTMLButtonElement>(null);
  const focusActions = useCallback(() => {
    actionsRef.current?.focus();
  }, []);

  const threads = useQuery(threadsOptions);
  const allThreads = threads.data ?? [];
  const listed =
    view.kind === "thread"
      ? allThreads.find((thread) => thread.id === view.id)
      : undefined;
  const single = useQuery({
    ...orpc.chat.thread.queryOptions({
      input: { id: view.kind === "thread" ? view.id : "" },
    }),
    enabled:
      view.kind === "thread" && !threads.isPending && listed === undefined,
    retry: false,
  });
  const summary = listed ?? single.data;
  const unavailable = useUnavailableThread(chatKey);
  const missingThread =
    unavailable ||
    (view.kind === "thread" &&
      listed === undefined &&
      single.error instanceof ORPCError &&
      isDefinedError(single.error) &&
      single.error.code === "THREAD_NOT_FOUND");
  const threadFailed =
    view.kind === "thread" &&
    listed === undefined &&
    single.isError &&
    !missingThread;
  const inPanel = view.kind !== "main";

  const search = useChatSearch(currentRef);
  const shown = useInfiniteQuery({
    ...messagesOptions(currentRef ?? MAIN_THREAD),
    networkMode: search.open ? "always" : "online",
    enabled: view.kind !== "new" && !missingThread,
  });
  const messages = view.kind === "new" ? [] : threadMessages(shown.data);
  const loaded = view.kind === "new" || shown.data !== undefined;

  const composerRef = useRef<HTMLTextAreaElement>(null);
  const attachments = useAttachments(chatKey);
  const target: ThreadTarget =
    view.kind === "new" ? { new: {} } : (currentRef ?? MAIN_THREAD);
  const { pending, send, retry, discard, edit } = usePendingMessages(
    chatKey,
    target,
    (message) => {
      if (
        view.kind !== "new" ||
        message.threadId === null ||
        composerRef.current === null ||
        !router.matchRoute({ to: "/threads/new" })
      ) {
        return;
      }
      focusComposerAfterNavigation(`/threads/${message.threadId}`);
      void navigate({
        ...threadLocation(message.threadId),
        replace: true,
      });
    },
  );

  const { failedMessageId, mainUnread, mainReadUpToId, readFresh } =
    useStreamState();
  const readState = !readFresh
    ? undefined
    : view.kind === "main"
      ? { unread: mainUnread, readUpToId: mainReadUpToId ?? null }
      : view.kind === "thread" && summary !== undefined
        ? { unread: summary.unread, readUpToId: summary.readUpToId }
        : undefined;
  const unreadDivider = useUnreadDivider(readState, !hidden && pageVisible);
  const creating =
    view.kind === "new" && pending.some((entry) => entry.state !== "discarded");

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = shown;
  const loadOlder = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const { jumped, buttonRef: searchReturnRef } = search;
  const setActionsRef = useCallback(
    (node: HTMLButtonElement | null) => {
      actionsRef.current = node;
      searchReturnRef(node);
    },
    [searchReturnRef],
  );
  const searchJump =
    focusMessageId === undefined ? search.jumpTarget : undefined;
  const focusTarget = focusMessageId ?? searchJump;
  const location = useQuery({
    ...orpc.chat.locate.queryOptions({
      input: { messageId: focusMessageId ?? "" },
    }),
    enabled: focusMessageId !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });
  const clearFocus = useCallback(() => {
    void navigate({
      ...threadLocation(currentRef ?? MAIN_THREAD),
      replace: true,
    });
  }, [navigate, currentRef]);
  const finishFocus = useCallback(() => {
    if (searchJump === undefined) {
      clearFocus();
    } else {
      jumped(searchJump);
    }
  }, [searchJump, clearFocus, jumped]);
  const focusRef =
    searchJump !== undefined
      ? currentRef
      : location.data?.found === true
        ? threadRefOf(location.data.threadId)
        : undefined;
  const step =
    focusTarget === undefined ||
    !loaded ||
    focusRef === undefined ||
    focusRef !== currentRef
      ? undefined
      : focusStep({
          target: focusTarget,
          messages,
          hasOlder: hasNextPage,
          loadingOlder: isFetchingNextPage,
          olderFailed: shown.isFetchNextPageError,
          waitForNewer: searchJump === undefined || shown.isFetching,
        });

  const placement =
    focusMessageId === undefined
      ? undefined
      : focusLocation({
          failed: location.isError,
          found: location.data?.found,
          focusRef,
          currentRef,
        });
  useEffect(() => {
    if (placement === "notFound") {
      toast.error(t`Could not find the message.`);
      finishFocus();
    } else if (
      placement === "navigate" &&
      focusRef !== undefined &&
      focusMessageId !== undefined
    ) {
      void navigate({
        ...threadLocation(focusRef, focusMessageId),
        replace: true,
      });
    }
  }, [placement, focusMessageId, focusRef, navigate, finishFocus, t]);

  const older: OlderMatches =
    searchJump === undefined || (step !== "wait" && step !== "loadOlder")
      ? undefined
      : shown.isFetchNextPageError && !isFetchingNextPage
        ? "failed"
        : "loading";

  useEffect(() => {
    if (step === "giveUp") {
      toast.error(t`Could not find the message.`);
      finishFocus();
    } else if (step === "loadOlder") {
      void fetchNextPage();
    }
  }, [step, finishFocus, fetchNextPage, t]);

  const [submissions, setSubmissions] = useState(0);
  const [seenId, setSeenId] = useState<string>();
  const marked = useRef<string | undefined>(undefined);
  const readRef =
    view.kind === "thread"
      ? view.id
      : view.kind === "main" && !hidden
        ? MAIN_THREAD
        : undefined;
  const unread = view.kind === "main" ? mainUnread : summary?.unread === true;
  useEffect(() => {
    if (
      readRef === undefined ||
      !readFresh ||
      !pageVisible ||
      !unread ||
      seenId === undefined ||
      marked.current === seenId
    ) {
      return;
    }
    marked.current = seenId;
    void client.chat
      .markThreadRead({ id: readRef, upToId: seenId })
      .catch(() => {
        marked.current = undefined;
      });
  }, [readRef, readFresh, pageVisible, unread, seenId]);

  const bottomRef = useRef<HTMLDivElement>(null);
  const [bottomInset, setBottomInset] = useState(
    () => bottomInsets.get(chatKey) ?? 0,
  );
  useLayoutEffect(() => {
    const bottom = bottomRef.current;
    if (bottom === null) return;
    function measure(element: HTMLElement) {
      bottomInsets.set(chatKey, element.offsetHeight);
      setBottomInset(element.offsetHeight);
    }
    measure(bottom);
    const observer = new ResizeObserver(() => {
      measure(bottom);
    });
    observer.observe(bottom);
    return () => {
      observer.disconnect();
    };
  }, [chatKey]);

  const [moving, setMoving] = useState<readonly MessageDto[]>();
  const [moveFromSelection, setMoveFromSelection] = useState(false);
  const dialogOrigin = useRef<{ messageId?: string; opener: Element | null }>({
    opener: null,
  });
  const [info, setInfo] = useState<MessageDto>();
  const listRef = useRef<HTMLElement>(null);
  const selection = useMessageSelection(
    chatKey,
    view.kind !== "new" && shown.data !== undefined
      ? messages.map((message) => message.id)
      : undefined,
  );
  const selectedList = selection.active
    ? messages.filter((message) => selection.selected.has(message.id))
    : [];

  const wasSelecting = useRef(false);
  useEffect(() => {
    if (selection.active) {
      wasSelecting.current = true;
      return;
    }
    if (!wasSelecting.current) return;
    wasSelecting.current = false;
    const focused = document.activeElement;
    if (focused === null || focused === document.body) {
      listRef.current?.focus({ preventScroll: true });
    }
  }, [selection.active]);

  function focusComposer() {
    composerRef.current?.focus();
  }

  function goToMain() {
    if (composerRef.current === null) return;
    focusComposerAfterNavigation("/");
    void navigate({ to: "/" });
  }

  function editFailed(entry: PendingMessage) {
    focusComposer();
    void edit(entry, missingThread).then((outcome) => {
      if (composerRef.current === null) return;
      if (outcome === "sent") toast.success(t`This message was already sent.`);
      if (outcome === "edited" && missingThread) goToMain();
    });
  }

  const mainSearching = !inPanel && search.open && !selection.active;
  useEffect(() => {
    if (!mainSearching) return;
    setMainSearchOpen(true);
    return () => {
      setMainSearchOpen(false);
    };
  }, [mainSearching]);

  function focusAfterDialog() {
    const list = listRef.current;
    const { messageId, opener } = dialogOrigin.current;
    if (messageId === undefined) {
      return opener instanceof HTMLElement && opener.isConnected
        ? opener
        : list;
    }
    return list === null ? null : messageFocusTarget(list, messageId, opener);
  }

  function copySelection() {
    void navigator.clipboard.writeText(selectionText(i18n, selectedList)).then(
      () => {
        toast.success(t`Messages copied.`);
        selection.leave();
      },
      () => {
        toast.error(t`Could not copy the messages.`);
      },
    );
  }

  function shareSelection() {
    shareText(selectionText(i18n, selectedList)).then(
      () => {
        selection.leave();
      },
      (error: unknown) => {
        if (!isShareCancel(error)) {
          toast.error(t`Could not share the messages.`);
        }
      },
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      {!inPanel && (selection.active || search.open) && (
        <h1 tabIndex={-1} className="sr-only">
          <Trans>Main chat</Trans>
        </h1>
      )}
      {selection.active ? (
        <SelectionBar
          count={selectedList.length}
          className={inPanel ? undefined : "ps-16 md:ps-3"}
          onCancel={selection.leave}
          onCopy={copySelection}
          onMove={
            view.kind === "new"
              ? undefined
              : () => {
                  if (selectedList.length > MOVE_MESSAGES_MAX) {
                    toast.error(
                      t`You can move up to ${MOVE_MESSAGES_MAX} messages at once. Clear some of the selection.`,
                    );
                    return;
                  }
                  dialogOrigin.current = { opener: document.activeElement };
                  setMoveFromSelection(true);
                  setMoving(selectedList);
                }
          }
          onShare={canShareText() ? shareSelection : undefined}
        />
      ) : search.open ? (
        <ChatSearchBar
          search={search}
          main={!inPanel}
          chat={
            !loaded || threadFailed
              ? shown.isError || threadFailed
                ? "failed"
                : "loading"
              : messages.length === 0 && !hasNextPage
                ? "empty"
                : "ready"
          }
          older={older}
          onRetryOlder={() => {
            void fetchNextPage();
          }}
        />
      ) : inPanel ? (
        <PanelHeader
          closeLabel={t`Close thread`}
          phoneOnlyClose
          actions={
            summary !== undefined && (
              <>
                <ChatSearchButton
                  search={search}
                  main={false}
                  className="max-md:hidden"
                />
                <ThreadActions
                  thread={summary}
                  size="icon-touch"
                  triggerRef={setActionsRef}
                  onRename={() => {
                    setRenaming(true);
                  }}
                  onSearch={search.start}
                />
              </>
            )
          }
        >
          <EditableTitle
            thread={summary}
            editing={renaming}
            onEditingChange={setRenaming}
            focusActions={focusActions}
            fallback={
              view.kind === "new" ? (
                <ThreadTitle title="" />
              ) : missingThread ? (
                <Trans>Thread not found</Trans>
              ) : threadFailed ? (
                <Trans>Could not load the thread</Trans>
              ) : (
                <span className="sr-only">
                  <Trans>Loading thread…</Trans>
                </span>
              )
            }
          />
          {summary?.archivedAt != null && (
            <Badge variant="muted" className="ms-1">
              <Trans>Archived</Trans>
            </Badge>
          )}
        </PanelHeader>
      ) : (
        <header
          className={cn(CHAT_HEADER_CLASS, "justify-between ps-16 md:ps-3")}
        >
          <div className="flex min-w-0 items-center gap-2">
            <h1
              tabIndex={-1}
              className="min-w-0 truncate font-semibold outline-none"
            >
              {titleSwitches ? (
                <ThreadSwitcher>
                  <Trans>Main chat</Trans>
                </ThreadSwitcher>
              ) : (
                <Trans>Main chat</Trans>
              )}
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <ChatSearchButton search={search} main />
            <ChatActions />
          </div>
        </header>
      )}
      <FileDropZone
        className={CHAT_SHEET_CLASS}
        onFiles={(files) => {
          attachments.add(files);
          focusComposer();
        }}
      >
        <div
          {...(inPanel ? { "data-chat-panel": "" } : {})}
          className="relative flex min-w-0 flex-1 flex-col"
        >
          {missingThread && pending.length === 0 ? (
            <div className="flex flex-1 flex-col items-center gap-2 py-12 text-muted-foreground">
              <Trans>This thread does not exist.</Trans>
              <Link to="/" className={textLinkClass}>
                <Trans>Back to chat</Trans>
              </Link>
            </div>
          ) : !missingThread &&
            (!loaded ||
              threadFailed ||
              (view.kind === "thread" && summary === undefined)) ? (
            <LoadState
              className="flex-1 items-center py-12 text-base"
              failed={
                (shown.isError && !shown.isFetching) ||
                (threadFailed && !single.isFetching)
              }
              onRetry={() => {
                focusComposer();
                if (threadFailed) void single.refetch();
                void shown.refetch();
              }}
              loading={<Trans>Loading messages…</Trans>}
              error={<Trans>Could not load the messages.</Trans>}
            />
          ) : (
            <MessageList
              key={chatKey}
              scrollKey={chatKey}
              messages={messages}
              pending={visiblePending(messages, pending)}
              replyFailed={
                failedMessageId !== undefined &&
                messages.some((message) => message.id === failedMessageId)
              }
              hasOlder={view.kind !== "new" && hasNextPage}
              olderFailed={shown.isFetchNextPageError}
              loadingOlder={isFetchingNextPage}
              onLoadOlder={loadOlder}
              onRetry={(entry: PendingMessage) => {
                setSubmissions((count) => count + 1);
                retry(entry);
                focusComposer();
              }}
              missing={missingThread}
              onEdit={editFailed}
              onDiscard={discard}
              onJumpToLatest={focusComposer}
              focusMessageId={step === "show" ? focusTarget : undefined}
              focusMode={searchJump === undefined ? "focus" : "scroll"}
              onMessageFocused={finishFocus}
              search={
                search.open || search.closing
                  ? { pattern: search.pattern, currentId: search.currentId }
                  : undefined
              }
              submissions={submissions}
              bottomInset={bottomInset}
              cards={view.kind === "main" ? allThreads : []}
              emptyText={
                view.kind === "main"
                  ? undefined
                  : t`No messages yet. Send a message to start this thread.`
              }
              onMove={
                view.kind === "new"
                  ? undefined
                  : (message: MessageDto) => {
                      dialogOrigin.current = {
                        messageId: message.id,
                        opener: document.activeElement,
                      };
                      setMoveFromSelection(false);
                      setMoving([message]);
                    }
              }
              onSelect={
                view.kind === "new"
                  ? undefined
                  : (message: MessageDto) => {
                      selection.start(message.id);
                    }
              }
              onInfo={(message: MessageDto) => {
                dialogOrigin.current = {
                  messageId: message.id,
                  opener: document.activeElement,
                };
                setInfo(message);
              }}
              selection={
                selection.active
                  ? {
                      selected: selection.selected,
                      onToggle: selection.toggle,
                    }
                  : undefined
              }
              listRef={listRef}
              onReply={
                view.kind === "new"
                  ? undefined
                  : (message: MessageDto) => {
                      startReply(chatKey, message);
                      focusComposer();
                    }
              }
              onLatestSeen={setSeenId}
              unreadAfter={unreadDivider.unreadAfter}
              label={inPanel ? t`Thread messages` : undefined}
              chat={
                view.kind === "main"
                  ? MAIN_THREAD
                  : view.kind === "thread"
                    ? view.id
                    : undefined
              }
            />
          )}
          <div
            ref={bottomRef}
            className="pointer-events-none absolute inset-x-0 bottom-0"
          >
            <ModelNotice />
            <Composer
              ref={composerRef}
              chatKey={chatKey}
              label={inPanel ? t`Reply in thread` : undefined}
              placeholder={inPanel ? t`Reply in thread` : undefined}
              onSend={(text, files, replyTo) => {
                unreadDivider.clear();
                setSubmissions((count) => count + 1);
                send(text, files, replyTo);
              }}
              canSend={
                loaded &&
                !missingThread &&
                !threadFailed &&
                !creating &&
                (view.kind !== "thread" || summary !== undefined)
              }
              onMoveToMain={missingThread ? goToMain : undefined}
              blockedHint={
                creating
                  ? t`You can send more once the thread exists.`
                  : missingThread
                    ? t`This thread no longer exists.`
                    : undefined
              }
              attachments={attachments}
            />
          </div>
        </div>
        <MoveDialog
          messages={moving}
          returnFocus={(moved) =>
            moved ? listRef.current : focusAfterDialog()
          }
          onClose={() => {
            setMoving(undefined);
          }}
          onMoved={moveFromSelection ? selection.leave : undefined}
        />
        <MessageInfoDialog
          message={info}
          threads={allThreads}
          returnFocus={focusAfterDialog}
          onClose={() => {
            setInfo(undefined);
          }}
        />
      </FileDropZone>
    </div>
  );
}
