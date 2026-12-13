import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError, ORPCError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRightIcon, SpoolIcon, XIcon } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { MoveSuggestionDto } from "@/definitions/moveSuggestion.defn";
import {
  MAIN_THREAD,
  type ThreadSummaryDto,
  threadRefOf,
} from "@/definitions/thread.defn";
import { client } from "@/lib/orpc";

import { suggestionsOptions, threadLocation } from "./chatView";

export function MoveSuggestionBanner({
  suggestion,
  threads,
  marked,
  onToggleMarked,
  onDone,
  onFocusLost,
}: {
  suggestion: MoveSuggestionDto;
  threads: readonly ThreadSummaryDto[];
  marked: boolean;
  onToggleMarked: () => void;
  onDone: (announcement: string) => void;
  onFocusLost: () => void;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const focusLost = useRef(onFocusLost);
  useLayoutEffect(() => {
    focusLost.current = onFocusLost;
  });
  useLayoutEffect(() => {
    const section = sectionRef.current;
    return () => {
      if (section?.contains(document.activeElement) === true) {
        focusLost.current();
      }
    };
  }, []);
  const { t } = useLingui();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  function forget() {
    queryClient.setQueryData(suggestionsOptions().queryKey, (list) =>
      list?.filter((entry) => entry.id !== suggestion.id),
    );
  }
  const count = suggestion.messageIds.length;
  const { target } = suggestion;
  const targetTitle =
    target.kind === "new"
      ? target.title
      : target.thread === MAIN_THREAD
        ? undefined
        : (threads.find((thread) => thread.id === target.thread)?.title ?? "");
  const first = suggestion.messageIds[0];

  const move = useMutation({
    mutationFn: () => client.chat.acceptSuggestion({ id: suggestion.id }),
    onSuccess: ({ threadId }) => {
      const ref = threadRefOf(threadId);
      onFocusLost();
      toast.success(t`Moved.`, {
        action: {
          label: t`Open`,
          onClick: () => {
            void navigate(threadLocation(ref, first));
          },
        },
      });
    },
    onError: (error) => {
      if (isGone(error)) forget();
      toast.error(
        isGone(error)
          ? t`The suggestion is no longer available.`
          : count === 1
            ? t`Could not move the message.`
            : t`Could not move the messages.`,
      );
    },
  });
  const dismiss = useMutation({
    mutationFn: () => client.chat.dismissSuggestion({ id: suggestion.id }),
    onSuccess: () => {
      onDone(t`Suggestion dismissed.`);
      onFocusLost();
    },
    onError: (error) => {
      if (isGone(error)) {
        forget();
        return;
      }
      toast.error(t`Could not dismiss the suggestion.`);
    },
  });

  return (
    <div className="px-3 pt-2 md:px-6">
      <section
        ref={sectionRef}
        aria-label={t`Move suggestion`}
        className="pointer-events-auto mx-auto flex max-w-4xl flex-col gap-2 rounded-xl border bg-card px-4 py-3 text-sm shadow-sm sm:flex-row sm:items-center sm:gap-3"
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <SpoolIcon
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
          <div className="flex min-w-0 flex-col items-start gap-0.5">
            <p className="font-medium text-pretty">
              {target.kind === "new" ? (
                targetTitle === "" ? (
                  <Plural
                    value={count}
                    one="Move # message to a new thread?"
                    other="Move # messages to a new thread?"
                  />
                ) : (
                  <Plural
                    value={count}
                    one={`Move # message to a new thread "${targetTitle}"?`}
                    other={`Move # messages to a new thread "${targetTitle}"?`}
                  />
                )
              ) : targetTitle === undefined ? (
                <Plural
                  value={count}
                  one="Move # message to main?"
                  other="Move # messages to main?"
                />
              ) : targetTitle === "" ? (
                <Plural
                  value={count}
                  one="Move # message to an unnamed thread?"
                  other="Move # messages to an unnamed thread?"
                />
              ) : (
                <Plural
                  value={count}
                  one={`Move # message to "${targetTitle}"?`}
                  other={`Move # messages to "${targetTitle}"?`}
                />
              )}
            </p>
            <button
              type="button"
              onClick={onToggleMarked}
              className="min-h-6 rounded-sm text-xs text-muted-foreground underline underline-offset-3 focus-ring outline-none hover:text-foreground"
            >
              {marked ? (
                <Trans>Hide messages</Trans>
              ) : (
                <Trans>Show messages</Trans>
              )}
            </button>
          </div>
        </div>
        <div className="flex shrink-0 justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={move.isPending}
            isPending={dismiss.isPending}
            onClick={() => {
              dismiss.mutate();
            }}
          >
            <XIcon aria-hidden />
            <Trans>Dismiss</Trans>
          </Button>
          <Button
            size="sm"
            disabled={dismiss.isPending}
            isPending={move.isPending}
            onClick={() => {
              move.mutate();
            }}
          >
            <ArrowRightIcon aria-hidden />
            <Trans>Move</Trans>
          </Button>
        </div>
      </section>
    </div>
  );
}

function isGone(error: unknown): boolean {
  return (
    error instanceof ORPCError &&
    isDefinedError(error) &&
    error.code === "SUGGESTION_NOT_FOUND"
  );
}
