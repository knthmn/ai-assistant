import { Radio } from "@base-ui/react/radio";
import { useLingui as useLinguiContext } from "@lingui/react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { CheckIcon, CircleAlertIcon, SearchIcon } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import { DialogClose } from "@/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { RadioGroup } from "@/components/ui/radio-group";
import type { MessageDto } from "@/definitions/message.defn";
import {
  MAIN_THREAD,
  type ThreadRef,
  type ThreadSummaryDto,
  threadRefOf,
} from "@/definitions/thread.defn";
import { client } from "@/lib/orpc";

import {
  ChatDialog,
  ChatDialogBody,
  ChatDialogFooter,
  ChatDialogHeader,
  MessageExcerpt,
} from "./ChatDialog";
import { NEW_THREAD, threadLocation, threadsOptions } from "./chatView";
import {
  movedToNewThread,
  openTargets,
  startedLabels,
  titleMatches,
} from "./moveTargets";

const FIND_MIN_THREADS = 10;

export function MoveDialog({
  messages,
  returnFocus,
  onClose,
  onMoved,
}: {
  messages: readonly MessageDto[] | undefined;
  returnFocus: (moved: boolean) => HTMLElement | null;
  onClose: () => void;
  onMoved?: (() => void) | undefined;
}) {
  const [shown, setShown] = useState(messages);
  if (messages !== undefined && messages !== shown) setShown(messages);
  const [locked, setLocked] = useState(false);
  const moved = useRef(false);
  return (
    <ChatDialog
      open={messages !== undefined && messages.length > 0}
      locked={locked}
      onClose={onClose}
      returnFocus={() => {
        const target = returnFocus(moved.current);
        moved.current = false;
        return target;
      }}
    >
      {({ titleRef, fieldRef }) =>
        shown !== undefined &&
        shown.length > 0 && (
          <MoveForm
            messages={shown}
            titleRef={titleRef}
            fieldRef={fieldRef}
            onLock={setLocked}
            onDone={() => {
              moved.current = true;
              onClose();
              onMoved?.();
            }}
          />
        )
      }
    </ChatDialog>
  );
}

function MoveForm({
  messages,
  titleRef,
  fieldRef,
  onLock,
  onDone,
}: {
  messages: readonly MessageDto[];
  titleRef: RefObject<HTMLHeadingElement | null>;
  fieldRef: RefObject<HTMLInputElement | null>;
  onLock: (locked: boolean) => void;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const threads = useQuery(threadsOptions);
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<string>();
  const threadsBefore = useRef<ReadonlySet<ThreadRef>>(undefined);
  const errorRef = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const first = messages.reduce((a, b) => (b.id < a.id ? b : a));
  const last = messages.reduce((a, b) => (b.id > a.id ? b : a));
  const from = threadRefOf(first.threadId);

  const open = useMemo(
    () => openTargets(threads.data ?? [], from),
    [threads.data, from],
  );
  const unnamed = t`Unnamed thread`;
  const hits = open.filter(({ title }) =>
    titleMatches(title || unnamed, query),
  );
  const showMain = from !== MAIN_THREAD && titleMatches(t`Main chat`, query);
  if (
    target !== undefined &&
    target !== NEW_THREAD &&
    !(target === MAIN_THREAD && showMain) &&
    !hits.some(({ id }) => id === target)
  ) {
    setTarget(undefined);
  }

  const move = useMutation({
    networkMode: "always",
    mutationFn: async (
      chosen: string,
    ): Promise<{ threadId: string | null }> => {
      if (threadsBefore.current === undefined) {
        threadsBefore.current = new Set<ThreadRef>([
          MAIN_THREAD,
          ...(threads.data ?? []).map((thread) => thread.id),
        ]);
      } else if (chosen === NEW_THREAD) {
        const check = first === last ? [first] : [first, last];
        const found = await Promise.all(
          check.map(({ id }) => client.chat.locate({ messageId: id })),
        );
        const created = movedToNewThread({
          from,
          locations: found.map((at) =>
            at.found ? threadRefOf(at.threadId) : undefined,
          ),
          threadsBefore: threadsBefore.current,
        });
        if (created !== undefined) return { threadId: created };
      }
      return client.chat.moveMessage({
        messageIds: messages.map((message) => message.id),
        to: chosen === NEW_THREAD ? { new: {} } : chosen,
      });
    },
    onMutate: () => {
      onLock(true);
    },
    onSettled: () => {
      onLock(false);
    },
    onSuccess: ({ threadId }, chosen) => {
      const title =
        threads.data?.find((thread) => thread.id === chosen)?.title ?? "";
      const text =
        chosen === NEW_THREAD
          ? t`Moved to a new thread.`
          : chosen === MAIN_THREAD
            ? t`Moved to Main chat.`
            : title === ""
              ? t`Moved to an unnamed thread.`
              : t`Moved to ${title}.`;
      onDone();
      toast.success(text, {
        action: {
          label: t`Open`,
          onClick: () => {
            void navigate(threadLocation(threadRefOf(threadId), first.id));
          },
        },
      });
    },
  });
  const { isPending, isError } = move;
  useEffect(() => {
    if (isError) errorRef.current?.scrollIntoView({ block: "nearest" });
  }, [isError]);

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (target !== undefined && !isPending) move.mutate(target);
      }}
    >
      <ChatDialogHeader titleRef={titleRef} locked={isPending}>
        {messages.length === 1 ? (
          <Trans>Move message</Trans>
        ) : (
          <Plural
            value={messages.length}
            one="Move # message"
            other="Move # messages"
          />
        )}
      </ChatDialogHeader>
      <ChatDialogBody>
        {messages.length === 1 ? (
          <MessageExcerpt message={first} />
        ) : (
          <SentRange first={first.createdAt} last={last.createdAt} />
        )}
        <div className="flex shrink-0 flex-col gap-1.5">
          <span id={labelId} className="font-medium">
            <Trans>Move to</Trans>
          </span>
          <TargetPicker
            labelId={labelId}
            fieldRef={fieldRef}
            query={query}
            onQuery={setQuery}
            open={open}
            hits={hits}
            showMain={showMain}
            loaded={threads.data !== undefined}
            failed={threads.isError && !threads.isFetching}
            onRetry={() => void threads.refetch()}
            target={target}
            disabled={isPending}
            onChange={(next) => {
              setTarget(next);
              if (isError) move.reset();
            }}
          />
        </div>
        {isError && (
          <div
            ref={errorRef}
            className="flex shrink-0 items-center gap-1.5 text-destructive"
          >
            <CircleAlertIcon aria-hidden className="size-4 shrink-0" />
            <StatusMessage tone="error">
              {messages.length === 1 ? (
                <Trans>Could not move the message.</Trans>
              ) : (
                <Trans>Could not move the messages.</Trans>
              )}
            </StatusMessage>
          </div>
        )}
      </ChatDialogBody>
      <ChatDialogFooter>
        <DialogClose
          disabled={isPending}
          render={
            <Button
              type="button"
              variant="outline"
              className="pointer-coarse:h-11"
            />
          }
        >
          <Trans>Cancel</Trans>
        </DialogClose>
        <Button
          type="submit"
          className="pointer-coarse:h-11"
          disabled={target === undefined}
          focusableWhenDisabled
          isPending={isPending}
        >
          {isError ? <Trans>Try again</Trans> : <Trans>Move</Trans>}
        </Button>
      </ChatDialogFooter>
    </form>
  );
}

function SentRange({ first, last }: { first: Date; last: Date }) {
  const { i18n } = useLinguiContext();
  const format = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const start = format.format(first);
  const end = format.format(last);
  return (
    <p className="shrink-0 text-muted-foreground">
      <Trans>
        First sent {start}. Last sent {end}.
      </Trans>
    </p>
  );
}

function TargetPicker({
  labelId,
  fieldRef,
  query,
  onQuery,
  open,
  hits,
  showMain,
  loaded,
  failed,
  onRetry,
  target,
  disabled,
  onChange,
}: {
  labelId: string;
  fieldRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQuery: (query: string) => void;
  open: readonly ThreadSummaryDto[];
  hits: readonly ThreadSummaryDto[];
  showMain: boolean;
  loaded: boolean;
  failed: boolean;
  onRetry: () => void;
  target: string | undefined;
  disabled: boolean;
  onChange: (target: string | undefined) => void;
}) {
  const { t } = useLingui();
  const { i18n } = useLinguiContext();
  const listRef = useRef<HTMLDivElement>(null);
  const [now] = useState(() => new Date());
  const labels = useMemo(
    () => startedLabels(open, i18n.locale, now),
    [open, i18n.locale, now],
  );
  const openCount = open.length;
  const mainTitle = t`Main chat`;
  const newTitle = t`New thread`;
  const titleOf = (thread: ThreadSummaryDto) =>
    thread.title === "" ? t`Unnamed thread` : thread.title;
  const typed = query.trim();

  function threadNote(thread: ThreadSummaryDto): string | undefined {
    const started = labels.get(thread.id);
    if (started !== undefined) return t`Started ${started}`;
    return thread.title === mainTitle || thread.title === newTitle
      ? t`Thread`
      : undefined;
  }

  return (
    <div className="flex flex-col rounded-md border border-input">
      {(openCount >= FIND_MIN_THREADS || query !== "") && (
        <InputGroup className="h-9 shrink-0 rounded-b-none border-0 border-b pointer-coarse:h-11">
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            ref={fieldRef}
            className="text-sm pointer-coarse:text-base"
            type="text"
            role="searchbox"
            autoComplete="off"
            enterKeyHint="search"
            aria-label={t`Find a thread by title`}
            placeholder={t`Find among ${openCount} threads`}
            value={query}
            readOnly={disabled}
            onChange={(event) => {
              onQuery(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") event.preventDefault();
              if (event.key === "ArrowDown") {
                event.preventDefault();
                listRef.current
                  ?.querySelector<HTMLElement>('[role="radio"]')
                  ?.focus();
              }
              if (event.key === "Escape" && query !== "") {
                event.preventDefault();
                event.stopPropagation();
                onQuery("");
              }
            }}
          />
        </InputGroup>
      )}
      <RadioGroup
        ref={listRef}
        aria-labelledby={labelId}
        value={target ?? null}
        disabled={disabled}
        onValueChange={(next) => {
          if (typeof next === "string") onChange(next);
        }}
        className="relative flex max-h-[min(20rem,calc(var(--dialog-area,100dvh)*0.45))] flex-col gap-0 overflow-y-auto p-1"
      >
        <TargetOption
          value={NEW_THREAD}
          title={newTitle}
          note={t`The assistant gives it a title.`}
        />
        {showMain && <TargetOption value={MAIN_THREAD} title={mainTitle} />}
        {hits.map((thread) => (
          <TargetOption
            key={thread.id}
            value={thread.id}
            title={titleOf(thread)}
            unnamed={thread.title === ""}
            note={threadNote(thread)}
          />
        ))}
      </RadioGroup>
      <div role="status" className="text-sm">
        {!loaded ? (
          failed ? (
            <div className="flex items-center justify-between gap-3 px-3 pb-2">
              <p>
                <Trans>Could not load the threads.</Trans>
              </p>
              <Button
                type="button"
                variant="outline"
                className="shrink-0 pointer-coarse:h-11"
                onClick={onRetry}
              >
                <Trans>Try again</Trans>
              </Button>
            </div>
          ) : (
            <p className="px-3 pb-3 text-muted-foreground">
              <Trans>Loading threads…</Trans>
            </p>
          )
        ) : (
          typed !== "" &&
          hits.length === 0 &&
          !showMain && (
            <p className="px-3 pb-3 wrap-anywhere">
              <Trans>No open thread title contains “{typed}”.</Trans>
            </p>
          )
        )}
      </div>
    </div>
  );
}

function TargetOption({
  value,
  title,
  unnamed = false,
  note,
}: {
  value: string;
  title: string;
  unnamed?: boolean;
  note?: string | undefined;
}): ReactNode {
  return (
    <Radio.Root
      value={value}
      aria-label={note === undefined ? title : `${title}, ${note}`}
      className="group/target flex min-h-9 w-full shrink-0 cursor-default items-center gap-3 rounded-sm px-2 py-1.5 text-start outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 data-checked:bg-accent"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("wrap-anywhere", unnamed && "italic")}>
          {title}
        </span>
        {note !== undefined && (
          <span className="text-xs text-muted-foreground">{note}</span>
        )}
      </span>
      <CheckIcon
        aria-hidden
        className="invisible size-4 shrink-0 group-data-checked/target:visible"
      />
    </Radio.Root>
  );
}
