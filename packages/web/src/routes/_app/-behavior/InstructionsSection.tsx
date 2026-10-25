import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { PageSection } from "@/components/layout/section";
import { LoadState, StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldHelp,
  FieldLabel,
} from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import {
  INSTRUCTIONS_MAX_LENGTH,
  type InstructionsDto,
} from "@/definitions/instructions.defn";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "../-settings/ConfirmDialog";
import { useFormatNumber } from "../-settings/settingsShared";
import { CountAnnouncement, useCharacterCountText } from "./characterCount";

const queryKey = ["instructions"] as const;
const STAYS_ON_PAGE = new Set(["/behavior", "/behavior/instructions"]);

export function InstructionsSection() {
  const instructions = useQuery({
    queryKey,
    queryFn: () => client.instructions.get(),
    staleTime: 0,
    refetchOnMount: "always",
  });

  return (
    <InstructionsPageSection>
      {instructions.data === undefined || !instructions.isFetchedAfterMount ? (
        <LoadState
          failed={instructions.isError && !instructions.isFetching}
          onRetry={() => void instructions.refetch()}
          loading={<Trans>Loading instructions…</Trans>}
          error={<Trans>Could not load the instructions. Try again.</Trans>}
        />
      ) : (
        <InstructionsForm initial={instructions.data} />
      )}
    </InstructionsPageSection>
  );
}

type Feedback = "saved" | "error";

function InstructionsForm({ initial }: { initial: InstructionsDto }) {
  const queryClient = useQueryClient();
  const formatNumber = useFormatNumber();
  const { t } = useLingui();
  const [text, setText] = useState(initial.text);
  const [saved, setSaved] = useState(initial.text);
  const [tooLong, setTooLong] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const submittingRef = useRef(false);
  const leavingRef = useRef(false);
  const mutation = useMutation({
    mutationFn: (value: string) => client.instructions.set({ text: value }),
  });
  const length = text.trim().length;
  const max = formatNumber(INSTRUCTIONS_MAX_LENGTH);
  const countText = useCharacterCountText(length, INSTRUCTIONS_MAX_LENGTH);
  const unsaved = text.trim() !== saved;
  const blocker = useBlocker({
    shouldBlockFn: ({ next }) => unsaved && !STAYS_ON_PAGE.has(next.pathname),
    enableBeforeUnload: () => unsaved,
    withResolver: true,
  });
  useEffect(() => {
    if (blocker.status === "idle") leavingRef.current = false;
  }, [blocker.status]);

  async function save() {
    if (submittingRef.current) return;
    if (length > INSTRUCTIONS_MAX_LENGTH) {
      flushSync(() => {
        setTooLong(true);
        setFeedback(null);
      });
      textareaRef.current?.focus();
      return;
    }
    submittingRef.current = true;
    setFeedback(null);
    try {
      const result = await mutation.mutateAsync(text);
      queryClient.setQueryData(queryKey, result);
      flushSync(() => {
        setSaved(result.text);
        setText(result.text);
        setFeedback("saved");
      });
    } catch {
      flushSync(() => {
        setFeedback("error");
      });
      feedbackRef.current?.focus();
    } finally {
      mutation.reset();
      submittingRef.current = false;
    }
  }

  return (
    <form
      className="flex max-w-2xl flex-col gap-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field>
        <FieldLabel htmlFor="instructions-text">
          <Trans>Instructions for the assistant</Trans>
        </FieldLabel>
        <FieldHelp id="instructions-help">
          <Trans>
            For example: reply in German, do not send progress messages, ask
            before you buy anything. The assistant reads them before every
            reply. It cannot change them.
          </Trans>
        </FieldHelp>
        <Textarea
          ref={textareaRef}
          id="instructions-text"
          name="instructions"
          value={text}
          rows={10}
          readOnly={mutation.isPending}
          aria-describedby={
            tooLong
              ? "instructions-help instructions-error instructions-count"
              : "instructions-help instructions-count"
          }
          aria-invalid={tooLong ? true : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setTooLong(false);
            setFeedback(null);
          }}
        />
        <FieldHelp id="instructions-count">{countText}</FieldHelp>
        {tooLong ? (
          <FieldError id="instructions-error">
            <Trans>
              Shorten the instructions to {max} characters or fewer.
            </Trans>
          </FieldError>
        ) : null}
        <CountAnnouncement text={countText} active />
      </Field>
      <div className="flex flex-col items-start gap-3">
        <Button type="submit" isPending={mutation.isPending}>
          <Trans>Save instructions</Trans>
        </Button>
        <StatusMessage
          ref={feedbackRef}
          tone={feedback === "error" ? "error" : "muted"}
        >
          {feedback === "saved" ? (
            <Trans>Instructions saved.</Trans>
          ) : feedback === "error" ? (
            <Trans>Could not save the instructions. Try again.</Trans>
          ) : null}
        </StatusMessage>
      </div>
      <ConfirmDialog
        open={blocker.status === "blocked"}
        onOpenChange={(open) => {
          if (!open && !leavingRef.current) blocker.reset?.();
        }}
        finalFocus={textareaRef}
        title={t`Leave without saving the instructions?`}
        confirmLabel={t`Leave without saving`}
        onConfirm={() => {
          leavingRef.current = true;
          blocker.proceed?.();
        }}
      >
        <Trans>Your changes to the instructions are lost.</Trans>
      </ConfirmDialog>
    </form>
  );
}

function InstructionsPageSection({ children }: { children: ReactNode }) {
  return (
    <PageSection
      title={<Trans>Instructions</Trans>}
      description={
        <Trans>
          Tell the assistant how to work and how to reply. Only you can change
          these instructions.
        </Trans>
      }
    >
      {children}
    </PageSection>
  );
}
