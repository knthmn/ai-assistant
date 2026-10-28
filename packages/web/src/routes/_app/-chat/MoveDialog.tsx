import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type RefObject, type SubmitEvent, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { MessageDto } from "@/definitions/message.defn";
import {
  MAIN_THREAD,
  type ThreadSummaryDto,
  threadRefOf,
} from "@/definitions/thread.defn";
import { client } from "@/lib/orpc";

import { NEW_THREAD, threadLocation } from "./chatView";

export function MoveDialog({
  message,
  threads,
  finalFocus,
  onClose,
}: {
  message: MessageDto | undefined;
  threads: readonly ThreadSummaryDto[];
  finalFocus: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const moved = useRef(false);
  return (
    <Dialog
      open={message !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        finalFocus={() => {
          const afterMove = moved.current;
          moved.current = false;
          return afterMove ? finalFocus.current : true;
        }}
      >
        {message !== undefined && (
          <MoveForm
            message={message}
            threads={threads}
            onDone={() => {
              moved.current = true;
              onClose();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MoveForm({
  message,
  threads,
  onDone,
}: {
  message: MessageDto;
  threads: readonly ThreadSummaryDto[];
  onDone: () => void;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const current = threadRefOf(message.threadId);
  const choices = [
    ...(current === MAIN_THREAD
      ? []
      : [{ value: MAIN_THREAD, label: t`Main` }]),
    ...threads
      .filter((thread) => thread.archivedAt === null && thread.id !== current)
      .map((thread) => ({
        value: thread.id,
        label: thread.title || t`Unnamed thread`,
      })),
    { value: NEW_THREAD, label: t`New thread` },
  ];
  const [target, setTarget] = useState(choices[0]?.value ?? NEW_THREAD);
  const move = useMutation({
    mutationFn: () =>
      client.chat.moveMessage({
        messageId: message.id,
        to: target === NEW_THREAD ? { new: {} } : target,
      }),
    onSuccess: ({ threadId }) => {
      const ref = threadRefOf(threadId);
      const title = threads.find((thread) => thread.id === target)?.title ?? "";
      const text =
        target === NEW_THREAD
          ? t`Moved to a new thread.`
          : target === MAIN_THREAD
            ? t`Moved to main.`
            : title === ""
              ? t`Moved to an unnamed thread.`
              : t`Moved to ${title}.`;
      onDone();
      toast.success(text, {
        action: {
          label: t`Open`,
          onClick: () => {
            void navigate(threadLocation(ref, message.id));
          },
        },
      });
    },
    onError: () => {
      toast.error(t`Could not move the message.`);
    },
  });

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    move.mutate();
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-6">
      <DialogHeader>
        <DialogTitle>
          <Trans>Move to thread</Trans>
        </DialogTitle>
      </DialogHeader>
      <Field>
        <Select
          items={choices}
          value={target}
          onValueChange={(next) => {
            if (next !== null) setTarget(next);
          }}
        >
          <SelectTrigger aria-label={t`Thread`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          <Trans>Cancel</Trans>
        </DialogClose>
        <Button type="submit" isPending={move.isPending}>
          <Trans>Move</Trans>
        </Button>
      </DialogFooter>
    </form>
  );
}
