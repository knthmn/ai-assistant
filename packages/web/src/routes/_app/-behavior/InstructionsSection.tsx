import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { cn } from "cn";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { INSTRUCTIONS_MAX_LENGTH } from "@/definitions/instructions.defn";
import { client } from "@/lib/orpc";

import { BehaviorDialog } from "./BehaviorDialog";
import { About, LoadState, Problem } from "./BehaviorState";
import { CountAnnouncement, useCharacterCountText } from "./characterCount";

const queryKey = ["instructions"] as const;

export function InstructionsSection() {
  const { t } = useLingui();
  const instructions = useQuery({
    queryKey,
    queryFn: () => client.instructions.get(),
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
    networkMode: "always",
  });
  return (
    <div className="flex flex-1 flex-col pt-1">
      <About>
        <Trans>
          You write these. The assistant and its agents follow them and cannot
          change them.
        </Trans>
      </About>
      {instructions.data === undefined || !instructions.isFetchedAfterMount ? (
        <LoadState
          query={instructions}
          loading={t`Loading instructions…`}
          error={t`Could not load the instructions.`}
        />
      ) : (
        <InstructionsForm initial={instructions.data.text} />
      )}
    </div>
  );
}

function InstructionsForm({ initial }: { initial: string }) {
  const { t } = useLingui();
  const cache = useQueryClient();
  const [draft, setDraft] = useState<{ text: string; base: string }>();
  const [discard, setDiscard] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const text = draft?.text ?? initial;
  const dirty = text.trim() !== (draft?.base ?? initial);
  const length = text.trim().length;
  const long = length > INSTRUCTIONS_MAX_LENGTH;
  const count = useCharacterCountText(length, INSTRUCTIONS_MAX_LENGTH);
  const save = useMutation({
    mutationFn: () => client.instructions.set({ text }),
    networkMode: "always",
    gcTime: 0,
    onSuccess: async (result) => {
      await cache.cancelQueries({ queryKey });
      cache.setQueryData(queryKey, result);
      setDraft(undefined);
    },
  });
  const blocker = useBlocker({
    shouldBlockFn: ({ next }) =>
      dirty && next.pathname !== "/behavior/instructions",
    enableBeforeUnload: () => dirty,
    withResolver: true,
  });
  const leaving = blocker.status === "blocked";
  function cancel() {
    setDiscard(false);
    blocker.reset?.();
  }
  return (
    <form
      className="flex flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (long) field.current?.focus();
        else if (dirty && !save.isPending) save.mutate();
      }}
    >
      <label htmlFor="instructions-text" className="pb-1.5 text-sm font-medium">
        <Trans>Instructions for the assistant</Trans>
      </label>
      <Textarea
        ref={field}
        id="instructions-text"
        name="instructions"
        value={text}
        readOnly={save.isPending}
        aria-invalid={long}
        aria-describedby="instructions-count instructions-feedback"
        placeholder={t`For example:\nReply in German.\nAsk before you buy anything.`}
        onChange={(event) => {
          setDraft({ base: draft?.base ?? initial, text: event.target.value });
          save.reset();
        }}
        className="field-sizing-content min-h-64 flex-1 resize-none rounded-md bg-background py-2.5 text-base/6 md:text-sm/6"
      />
      <div
        data-sticky-footer=""
        className="sticky bottom-0 -mx-4 mt-3 -mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-t bg-background px-4 py-3 text-sm md:-mx-6 md:px-6"
      >
        <div
          role="status"
          id="instructions-feedback"
          className="basis-full empty:hidden"
        >
          {long ? (
            <Problem>
              <Trans>Shorten the text to save it.</Trans>
            </Problem>
          ) : save.isError ? (
            <Problem>
              <Trans>Could not save. Your changes are still here.</Trans>
            </Problem>
          ) : save.isSuccess ? (
            save.data.text === "" ? (
              <Trans>Instructions removed.</Trans>
            ) : (
              <Trans>
                Saved. Applies from the assistant’s next step, also in work that
                is already running.
              </Trans>
            )
          ) : null}
        </div>
        <span
          id="instructions-count"
          className={cn(
            "min-w-0 flex-1 text-muted-foreground tabular-nums",
            long && "text-destructive",
          )}
        >
          {count}
        </span>
        <CountAnnouncement text={count} />
        <Button
          type="button"
          variant="outline"
          className={cn("pointer-coarse:h-11", !dirty && "invisible")}
          disabled={save.isPending}
          onClick={() => {
            setDiscard(true);
          }}
        >
          <Trans>Discard</Trans>
        </Button>
        <Button
          type="submit"
          className="pointer-coarse:h-11"
          disabled={!dirty || long}
          focusableWhenDisabled
          isPending={save.isPending}
        >
          {save.isError ? <Trans>Try again</Trans> : <Trans>Save</Trans>}
        </Button>
      </div>
      {discard || leaving ? (
        <BehaviorDialog
          confirm
          title={leaving ? t`Leave without saving?` : t`Discard your changes?`}
          finalFocus={() => field.current}
          initialFocus={keep}
          onClose={cancel}
          footer={
            <>
              <Button
                ref={keep}
                type="button"
                variant="outline"
                onClick={cancel}
              >
                <Trans>Keep editing</Trans>
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  if (leaving) blocker.proceed();
                  else {
                    setDraft(undefined);
                    save.reset();
                    setDiscard(false);
                  }
                }}
              >
                {leaving ? (
                  <Trans>Leave without saving</Trans>
                ) : (
                  <Trans>Discard</Trans>
                )}
              </Button>
            </>
          }
        >
          <p>
            {leaving ? (
              <Trans>Your changes to the instructions are lost.</Trans>
            ) : (
              <Trans>The instructions go back to the last saved version.</Trans>
            )}
          </p>
        </BehaviorDialog>
      ) : null}
    </form>
  );
}
