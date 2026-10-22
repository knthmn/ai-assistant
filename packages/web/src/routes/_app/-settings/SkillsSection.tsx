import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Markdown } from "@/components/Markdown";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_FILE_MAX_BYTES,
  SKILL_NAME_MAX_LENGTH,
  type SkillDetailDto,
  type SkillDto,
  type SkillProblem,
} from "@/definitions/skill.defn";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "./ConfirmDialog";
import {
  type Removal,
  RemovalStatus,
  useFormatNumber,
  useRemovalStatus,
} from "./settingsShared";

const skillsQueryKey = ["skills"] as const;

export function SkillsSection() {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const skills = useQuery({
    queryKey: skillsQueryKey,
    queryFn: () => client.skill.list(),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const removal = useRemovalStatus();

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 ref={headingRef} tabIndex={-1} className="outline-none">
            <Trans>Skills</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          <Trans>
            Instructions the assistant keeps for how to do tasks, as folders on
            its machine. It reads a skill before it does a task that the skill
            covers. Built-in skills ship with the app and cannot be deleted.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <RemovalStatus
          removal={removal.removal}
          statusRef={removal.ref}
          deleted={<Trans>Skill deleted.</Trans>}
          missing={<Trans>This skill was deleted in the meantime.</Trans>}
        />
        {skills.data === undefined ? (
          <div role="status" className="flex flex-col items-start gap-3">
            {skills.isError ? (
              <>
                <p className="text-destructive">
                  {skills.isFetching ? (
                    <Trans>Loading skills…</Trans>
                  ) : (
                    <Trans>Could not load the skills. Try again.</Trans>
                  )}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  isPending={skills.isFetching}
                  onClick={() =>
                    void skills.refetch().then((result) => {
                      if (!result.isError) headingRef.current?.focus();
                    })
                  }
                >
                  <Trans>Try again</Trans>
                </Button>
              </>
            ) : (
              <p className="text-muted-foreground">
                <Trans>Loading skills…</Trans>
              </p>
            )}
          </div>
        ) : skills.data.skills.length === 0 && skills.data.omitted === 0 ? (
          <div className="flex flex-col items-start gap-2 text-sm">
            <p className="text-muted-foreground">
              <Trans>
                The assistant has no skills yet. When it sets up an integration
                or finds a way to do a task, it writes a skill for next time.
              </Trans>
            </p>
            <Link
              to="/"
              className="inline-flex min-h-6 items-center font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              <Trans>Talk to the assistant</Trans>
            </Link>
          </div>
        ) : (
          <>
            <ul className="flex flex-col gap-3">
              {skills.data.skills.map((skill) => (
                <li key={`${skill.source}:${skill.name}`}>
                  <SkillItem skill={skill} onRemoved={removal.announce} />
                </li>
              ))}
            </ul>
            {skills.data.omitted === 0 ? null : (
              <OmittedNotice count={skills.data.omitted} />
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function SkillItem({
  skill,
  onRemoved,
}: {
  skill: SkillDto;
  onRemoved: (removal: Removal) => void;
}) {
  const queryClient = useQueryClient();
  const { t } = useLingui();
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const submittingRef = useRef(false);
  const id = useId();
  const name = skill.name;
  const headingId = `${id}-heading`;
  const panelId = `${id}-instructions`;
  const detailKey = [...skillsQueryKey, skill.source, skill.name];
  const detail = useQuery({
    queryKey: detailKey,
    queryFn: async () => {
      try {
        return await client.skill.read({
          source: skill.source,
          name: skill.name,
        });
      } catch (error) {
        if (error instanceof ORPCError && error.code === "SKILL_NOT_FOUND") {
          await queryClient.invalidateQueries({
            queryKey: skillsQueryKey,
            exact: true,
          });
          onRemoved("missing");
        }
        throw error;
      }
    },
    enabled: expanded,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const remove = useMutation({
    mutationFn: () => client.skill.delete({ name: skill.name }),
    gcTime: 0,
  });

  async function finishRemoval(kind: Removal) {
    flushSync(() => {
      setExpanded(false);
    });
    queryClient.removeQueries({ queryKey: detailKey, exact: true });
    await queryClient.invalidateQueries({
      queryKey: skillsQueryKey,
      exact: true,
    });
    onRemoved(kind);
  }

  async function retryDetail() {
    const result = await detail.refetch();
    if (!result.isError) toggleRef.current?.focus();
  }

  async function deleteSkill() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setFailed(false);
    try {
      await remove.mutateAsync();
      await finishRemoval("deleted");
    } catch (error) {
      if (error instanceof ORPCError && error.code === "SKILL_NOT_FOUND") {
        await finishRemoval("missing");
        return;
      }
      flushSync(() => {
        setFailed(true);
      });
      feedbackRef.current?.focus();
    } finally {
      remove.reset();
      submittingRef.current = false;
    }
  }

  return (
    <article
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3
          id={headingId}
          className="font-mono text-base font-semibold break-all"
        >
          {skill.name}
        </h3>
        {skill.source === "app" ? (
          <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            <Trans>Built in</Trans>
          </span>
        ) : null}
      </div>
      {skill.description === null ? null : (
        <p className="text-sm break-words">{skill.description}</p>
      )}
      {skill.problem === null ? null : (
        <p className="text-sm text-destructive">
          <ProblemText problem={skill.problem} />{" "}
          {skill.problem === "duplicate-name" ? null : skill.source ===
            "app" ? (
            <Trans>Update the app to fix it.</Trans>
          ) : (
            <Trans>Ask the assistant to fix it.</Trans>
          )}
        </p>
      )}
      <p className="font-mono text-xs break-all text-muted-foreground">
        {skill.path}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button
          ref={toggleRef}
          type="button"
          variant="outline"
          aria-expanded={expanded}
          aria-controls={panelId}
          aria-describedby={headingId}
          onClick={() => {
            setExpanded((current) => !current);
          }}
        >
          {expanded ? (
            <Trans>Hide instructions</Trans>
          ) : (
            <Trans>Show instructions</Trans>
          )}
        </Button>
        {skill.source === "agent" ? (
          <ConfirmDialog
            trigger={
              <Button
                type="button"
                variant="outline"
                aria-describedby={headingId}
                isPending={remove.isPending}
              />
            }
            triggerLabel={t`Delete skill`}
            title={t`Delete the skill ${name}?`}
            confirmLabel={t`Delete skill`}
            onConfirm={() => void deleteSkill()}
          >
            <Trans>
              The skill folder and every file in it are removed from the
              assistant’s machine. You cannot restore them.
            </Trans>
          </ConfirmDialog>
        ) : null}
      </div>
      <div
        id={panelId}
        hidden={!expanded}
        className="flex flex-col gap-3 rounded-md border bg-muted/30 p-3 text-sm"
      >
        {expanded ? (
          <>
            <div role="status" className="text-muted-foreground empty:hidden">
              {detail.isFetching && detail.data === undefined ? (
                <Trans>Loading instructions…</Trans>
              ) : detail.isError ? (
                <span className="text-destructive">
                  <Trans>Could not load the instructions.</Trans>
                </span>
              ) : null}
            </div>
            {detail.isError ? (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                isPending={detail.isFetching}
                onClick={() => void retryDetail()}
              >
                <Trans>Try again</Trans>
              </Button>
            ) : null}
            {detail.data === undefined ? null : (
              <SkillDetail detail={detail.data} markdownId={`skill-${id}`} />
            )}
          </>
        ) : null}
      </div>
      <p
        ref={feedbackRef}
        tabIndex={-1}
        role="status"
        className="text-sm text-destructive outline-none empty:hidden"
      >
        {failed ? <Trans>Could not delete the skill. Try again.</Trans> : null}
      </p>
    </article>
  );
}

function SkillDetail({
  detail,
  markdownId,
}: {
  detail: SkillDetailDto;
  markdownId: string;
}) {
  return (
    <>
      {detail.body === null ? (
        <p className="text-muted-foreground">
          <Trans>
            The instructions cannot be shown. See the problem above.
          </Trans>
        </p>
      ) : detail.body.trim() === "" ? (
        <p className="text-muted-foreground">
          <Trans>SKILL.md has no instructions.</Trans>
        </p>
      ) : (
        <Markdown
          id={markdownId}
          text={detail.body}
          headingOffset={3}
          relativeLinks="text"
        />
      )}
      {detail.files.length === 0 ? null : (
        <div className="flex flex-col gap-1">
          <h4 className="font-semibold">
            <Trans>Other files</Trans>
          </h4>
          <ul className="flex flex-col font-mono text-xs">
            {detail.files.map((file) => (
              <li key={file} className="break-all">
                {file}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function OmittedNotice({ count }: { count: number }) {
  return (
    <p className="text-sm text-muted-foreground">
      <Plural
        value={count}
        one="# more skill folder is not listed."
        other="# more skill folders are not listed."
      />{" "}
      <Trans>Ask the assistant to delete skills it no longer needs.</Trans>
    </p>
  );
}

function ProblemText({ problem }: { problem: SkillProblem }) {
  const formatNumber = useFormatNumber();
  const max = formatNumber(SKILL_DESCRIPTION_MAX_LENGTH);
  const fileLimit = `${formatNumber(SKILL_FILE_MAX_BYTES / 1024)} KiB`;
  const nameMax = formatNumber(SKILL_NAME_MAX_LENGTH);
  switch (problem) {
    case "missing-file":
      return (
        <Trans>
          The assistant cannot use this skill: the folder has no SKILL.md.
        </Trans>
      );
    case "not-a-file":
      return (
        <Trans>
          The assistant cannot use this skill: SKILL.md is not a regular file.
        </Trans>
      );
    case "too-large":
      return (
        <Trans>
          The assistant cannot use this skill: SKILL.md is larger than{" "}
          {fileLimit}.
        </Trans>
      );
    case "no-frontmatter":
      return (
        <Trans>
          The assistant cannot use this skill: SKILL.md does not start with a
          name and a description.
        </Trans>
      );
    case "invalid-yaml":
      return (
        <Trans>
          The assistant cannot use this skill: the name and description block is
          not valid YAML.
        </Trans>
      );
    case "unreadable":
      return (
        <Trans>
          The assistant cannot use this skill: the app cannot read SKILL.md.
        </Trans>
      );
    case "missing-name":
      return (
        <Trans>The assistant cannot use this skill: it has no name.</Trans>
      );
    case "invalid-name":
      return (
        <Trans>
          The assistant cannot use this skill: its name may only have lowercase
          letters, digits and single hyphens, and at most {nameMax} characters.
        </Trans>
      );
    case "name-mismatch":
      return (
        <Trans>
          The assistant cannot use this skill: its name is not the folder name.
        </Trans>
      );
    case "missing-description":
      return (
        <Trans>
          The assistant cannot use this skill: it has no description.
        </Trans>
      );
    case "long-description":
      return (
        <Trans>
          The assistant cannot use this skill: its description is longer than{" "}
          {max} characters.
        </Trans>
      );
    case "duplicate-name":
      return (
        <Trans>
          A built-in skill has the same name. Ask the assistant to rename this
          skill.
        </Trans>
      );
  }
}
