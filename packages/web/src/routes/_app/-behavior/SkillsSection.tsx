import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";

import { Markdown } from "@/components/Markdown";
import { Button } from "@/components/ui/button";
import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_FILE_MAX_BYTES,
  SKILL_NAME_MAX_LENGTH,
  type SkillDto,
  type SkillProblem,
} from "@/definitions/skill.defn";
import { client } from "@/lib/orpc";

import { useFormatNumber } from "../-settings/settingsShared";
import { BehaviorDialog, useCopyText } from "./BehaviorDialog";
import { BehaviorList } from "./BehaviorList";
import { About, LoadState, Problem } from "./BehaviorState";
import { skillsQuery } from "./skillsQuery";

function hasProblem(skill: SkillDto) {
  return skill.problem !== null;
}

export function SkillsSection() {
  const { t } = useLingui();
  const skills = useQuery(skillsQuery);
  const [skill, setSkill] = useState<SkillDto>();
  const trigger = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLDivElement>(null);
  const items =
    skills.data?.skills.toSorted(
      (a, b) => Number(hasProblem(b)) - Number(hasProblem(a)),
    ) ?? [];
  const omitted = skills.data?.omitted ?? 0;
  return (
    <div ref={section} tabIndex={-1} className="pt-1 outline-none">
      <About>
        <Trans>
          Procedures the assistant saves on its machine and follows for matching
          tasks. To change one, ask the assistant.
        </Trans>
      </About>
      {skills.data === undefined ? (
        <LoadState
          query={skills}
          loading={t`Loading skills…`}
          error={t`Could not load the skills.`}
        />
      ) : items.length === 0 ? (
        <p className="border-y py-5 text-sm">
          <Trans>
            No skills yet. The assistant saves one when it finds a way to do a
            task. You can also ask it to save how it did something.
          </Trans>
        </p>
      ) : (
        <BehaviorList
          label={t`Skills`}
          searchLabel={t`Find a skill`}
          items={items}
          problem={hasProblem}
          searchText={(entry) => `${entry.name} ${entry.description ?? ""}`}
          noMatches={(query) => t`No skills match “${query}”.`}
          row={(entry) => (
            <li
              key={entry.name}
              className="relative flex flex-col gap-0.5 py-3 hover:bg-muted/50"
            >
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={(event) => {
                  trigger.current = event.currentTarget;
                  setSkill(entry);
                }}
                className="w-fit rounded-sm text-start text-sm/6 font-medium wrap-anywhere focus-ring outline-none after:absolute after:inset-0"
              >
                {entry.name}
              </button>
              {entry.description !== null ? (
                <p className="line-clamp-2 wrap-anywhere text-muted-foreground">
                  {entry.description}
                </p>
              ) : null}
              {entry.problem !== null ? (
                <Problem>
                  <Trans>Cannot be used.</Trans>{" "}
                  <ProblemText problem={entry.problem} />
                </Problem>
              ) : null}
            </li>
          )}
        />
      )}
      {omitted > 0 ? (
        <p className="pt-3 text-sm text-muted-foreground">
          <Plural
            value={omitted}
            one="# more skill folder is not listed, and the assistant does not see it in its skill list."
            other="# more skill folders are not listed, and the assistant does not see them in its skill list."
          />{" "}
          <Trans>Delete skills you no longer need.</Trans>
        </p>
      ) : null}
      {skill ? (
        <SkillDialog
          skill={skill}
          onClose={() => {
            setSkill(undefined);
          }}
          finalFocus={() =>
            trigger.current?.isConnected ? trigger.current : section.current
          }
        />
      ) : null}
    </div>
  );
}

function SkillDialog({
  skill,
  onClose,
  finalFocus,
}: {
  skill: SkillDto;
  onClose: () => void;
  finalFocus: () => HTMLElement | null;
}) {
  const { t } = useLingui();
  const cache = useQueryClient();
  const copy = useCopyText();
  const id = useId();
  const [deleting, setDeleting] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const name = skill.name;
  async function forgetSkill() {
    const query = { queryKey: skillsQuery.queryKey, exact: true };
    await cache.cancelQueries(query);
    cache.setQueryData(
      skillsQuery.queryKey,
      (data) =>
        data && {
          ...data,
          skills: data.skills.filter((item) => item.name !== name),
        },
    );
    void cache.invalidateQueries(query);
  }
  const detail = useQuery({
    queryKey: ["skills", name],
    queryFn: async () => {
      try {
        return await client.skill.read({ name });
      } catch (error) {
        if (error instanceof ORPCError && error.code === "SKILL_NOT_FOUND") {
          void forgetSkill();
          return null;
        }
        throw error;
      }
    },
    retry: false,
    networkMode: "always",
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const remove = useMutation({
    networkMode: "always",
    gcTime: 0,
    mutationFn: async () => {
      try {
        await client.skill.delete({ name });
        return t`Skill deleted.`;
      } catch (error) {
        if (error instanceof ORPCError && error.code === "SKILL_NOT_FOUND")
          return t`This skill was already deleted.`;
        throw error;
      }
    },
    onSuccess: (message) => {
      void forgetSkill();
      toast.success(message);
      onClose();
    },
  });
  function resume() {
    setDeleting(false);
    remove.reset();
  }
  if (deleting)
    return (
      <BehaviorDialog
        confirm
        busy={remove.isPending}
        title={t`Delete ${name}?`}
        onClose={resume}
        initialFocus={cancel}
        finalFocus={finalFocus}
        footer={
          <>
            <Button
              ref={cancel}
              type="button"
              variant="outline"
              disabled={remove.isPending}
              onClick={resume}
            >
              <Trans>Cancel</Trans>
            </Button>
            <Button
              type="button"
              variant="destructive"
              isPending={remove.isPending}
              onClick={() => {
                remove.mutate();
              }}
            >
              {remove.isError ? (
                <Trans>Try again</Trans>
              ) : (
                <Trans>Delete skill</Trans>
              )}
            </Button>
          </>
        }
      >
        <p>
          <Trans>
            The skill folder and every file in it are removed from the
            assistant’s machine. They cannot be restored.
          </Trans>
        </p>
        <div role="alert">
          {remove.isError ? (
            <Problem>
              <Trans>Could not delete the skill.</Trans>
            </Problem>
          ) : null}
        </div>
      </BehaviorDialog>
    );
  const data = detail.data;
  return (
    <BehaviorDialog
      title={name}
      finalFocus={finalFocus}
      onClose={onClose}
      footer={
        <>
          {data !== null ? (
            <Button
              type="button"
              variant="ghost"
              className="-ms-2.5 me-auto text-destructive hover:text-destructive"
              onClick={() => {
                setDeleting(true);
              }}
            >
              <Trans>Delete skill</Trans>
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={onClose}>
            <Trans>Close</Trans>
          </Button>
        </>
      }
    >
      {skill.problem !== null ? (
        <Problem>
          <Trans>The assistant cannot use this skill.</Trans>{" "}
          <ProblemText problem={skill.problem} />{" "}
          <Trans>Ask the assistant to fix it.</Trans>
        </Problem>
      ) : null}
      {skill.description !== null ? <p>{skill.description}</p> : null}
      <div className="flex items-center gap-1">
        <code className="min-w-0 flex-1 font-mono text-xs/5 break-all text-muted-foreground">
          {skill.path}
        </code>
        <Button
          type="button"
          variant="ghost"
          size="icon-adaptive"
          aria-label={t`Copy path`}
          onClick={() => void copy(skill.path)}
        >
          <CopyIcon aria-hidden />
        </Button>
      </div>
      <section className="flex flex-col gap-2 border-t pt-4">
        <h3 className="font-semibold">
          <Trans>Instructions</Trans>
        </h3>
        {data === null ? (
          <div role="alert">
            <Problem>
              <Trans>This skill was deleted in the meantime.</Trans>
            </Problem>
          </div>
        ) : detail.isError ? (
          <div role="alert" className="flex items-center justify-between gap-3">
            <Problem>
              <Trans>Could not load the instructions.</Trans>
            </Problem>
            <Button
              type="button"
              variant="outline"
              className="pointer-coarse:h-11"
              isPending={detail.isFetching}
              onClick={() => void detail.refetch()}
            >
              <Trans>Try again</Trans>
            </Button>
          </div>
        ) : data === undefined ? (
          <p role="status" className="text-muted-foreground">
            <Trans>Loading instructions…</Trans>
          </p>
        ) : data.body === null ? (
          <p className="text-muted-foreground">
            <Trans>
              The instructions cannot be shown because of the problem above.
            </Trans>
          </p>
        ) : data.body.trim() === "" ? (
          <p className="text-muted-foreground">
            <Trans>SKILL.md has no instructions.</Trans>
          </p>
        ) : (
          <Markdown
            id={id}
            text={data.body}
            headingOffset={3}
            relativeLinks="text"
          />
        )}
      </section>
      {data && data.files.length > 0 ? (
        <section className="flex flex-col gap-2 border-t pt-4">
          <h3 className="font-semibold">
            <Trans>Other files</Trans>
          </h3>
          <ul className="flex flex-col gap-1 font-mono text-xs/5 text-muted-foreground">
            {data.files.map((file) => (
              <li key={file} className="break-all">
                {file}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </BehaviorDialog>
  );
}
function ProblemText({ problem }: { problem: SkillProblem }) {
  const formatNumber = useFormatNumber();
  const max = formatNumber(SKILL_DESCRIPTION_MAX_LENGTH);
  const fileLimit = `${formatNumber(SKILL_FILE_MAX_BYTES / 1024)} KiB`;
  const nameMax = formatNumber(SKILL_NAME_MAX_LENGTH);
  switch (problem) {
    case "missing-file":
      return <Trans>The folder has no SKILL.md.</Trans>;
    case "not-a-file":
      return <Trans>SKILL.md is not a regular file.</Trans>;
    case "too-large":
      return <Trans>SKILL.md is larger than {fileLimit}.</Trans>;
    case "no-frontmatter":
      return (
        <Trans>SKILL.md does not start with a name and a description.</Trans>
      );
    case "invalid-yaml":
      return <Trans>The name and description block is not valid YAML.</Trans>;
    case "unreadable":
      return <Trans>The app cannot read SKILL.md.</Trans>;
    case "missing-name":
      return <Trans>It has no name.</Trans>;
    case "invalid-name":
      return (
        <Trans>
          The folder name or the name in SKILL.md is not valid. Names use
          lowercase letters, digits and single hyphens, up to {nameMax}{" "}
          characters.
        </Trans>
      );
    case "name-mismatch":
      return <Trans>Its name is not the folder name.</Trans>;
    case "missing-description":
      return <Trans>It has no description.</Trans>;
    case "long-description":
      return <Trans>Its description is longer than {max} characters.</Trans>;
  }
}
