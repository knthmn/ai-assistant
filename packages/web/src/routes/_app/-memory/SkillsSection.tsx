import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  Disclosure,
  ItemCard,
  ItemMenu,
  useItemMenu,
  ItemTitle,
} from "@/components/layout/item";
import {
  ItemList,
  ItemSubheading,
  PageSection,
} from "@/components/layout/section";
import {
  EmptyState,
  LoadState,
  StatusMessage,
} from "@/components/layout/status";
import { Markdown } from "@/components/Markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MenuItem } from "@/components/ui/menu";
import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_FILE_MAX_BYTES,
  SKILL_NAME_MAX_LENGTH,
  type SkillDetailDto,
  type SkillDto,
  type SkillProblem,
} from "@/definitions/skill.defn";
import { client } from "@/lib/orpc";

import { ConfirmDialog } from "../-settings/ConfirmDialog";
import {
  type Removal,
  RemovalStatus,
  useFormatNumber,
  useRemovalStatus,
} from "../-settings/settingsShared";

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
    <PageSection
      title={<Trans>Skills</Trans>}
      headingRef={headingRef}
      description={
        <Trans>
          Instructions for tasks, kept as folders on the assistant’s machine. It
          reads a skill before a task that the skill covers. You cannot delete
          built-in skills.
        </Trans>
      }
    >
      <RemovalStatus
        removal={removal.removal}
        statusRef={removal.ref}
        deleted={<Trans>Skill deleted.</Trans>}
        missing={<Trans>This skill was deleted in the meantime.</Trans>}
      />
      {skills.data === undefined ? (
        <LoadState
          failed={skills.isError}
          retrying={skills.isFetching}
          onRetry={() =>
            void skills.refetch().then((result) => {
              if (!result.isError) headingRef.current?.focus();
            })
          }
          loading={<Trans>Loading skills…</Trans>}
          error={<Trans>Could not load the skills. Try again.</Trans>}
        />
      ) : skills.data.skills.length === 0 && skills.data.omitted === 0 ? (
        <EmptyState>
          <Trans>
            The assistant has no skills yet. When it sets up an integration or
            finds a way to do a task, it writes a skill for next time.
          </Trans>
        </EmptyState>
      ) : (
        <>
          <ItemList>
            {skills.data.skills.map((skill) => (
              <li key={`${skill.source}:${skill.name}`}>
                <SkillItem skill={skill} onRemoved={removal.announce} />
              </li>
            ))}
          </ItemList>
          {skills.data.omitted === 0 ? null : (
            <OmittedNotice count={skills.data.omitted} />
          )}
        </>
      )}
    </PageSection>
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
  const [removed, setRemoved] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const menu = useItemMenu();
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const disclosureRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  const id = useId();
  const name = skill.name;
  const headingId = `${id}-heading`;
  const detailKey = [...skillsQueryKey, skill.source, skill.name];
  const remove = useMutation({
    mutationFn: () => client.skill.delete({ name: skill.name }),
    gcTime: 0,
  });

  async function finishRemoval(kind: Removal) {
    flushSync(() => {
      setRemoved(true);
    });
    queryClient.removeQueries({ queryKey: detailKey, exact: true });
    await queryClient.invalidateQueries({
      queryKey: skillsQueryKey,
      exact: true,
    });
    onRemoved(kind);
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
    <ItemCard labelledBy={headingId}>
      <div className="flex flex-col gap-2">
        <ItemTitle
          id={headingId}
          mono
          badge={
            skill.source === "app" ? (
              <Badge variant="muted">
                <Trans>Built in</Trans>
              </Badge>
            ) : undefined
          }
          menu={
            skill.source === "agent" ? (
              <ItemMenu label={t`Actions for ${name}`} control={menu}>
                <MenuItem
                  variant="destructive"
                  disabled={remove.isPending}
                  onClick={() => {
                    setConfirmingDelete(true);
                  }}
                >
                  <Trans>Delete skill</Trans>
                </MenuItem>
              </ItemMenu>
            ) : undefined
          }
        >
          {skill.name}
        </ItemTitle>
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
      </div>
      {removed ? null : (
        <div ref={disclosureRef}>
          <Disclosure summary={<Trans>Instructions</Trans>}>
            <SkillInstructions
              skill={skill}
              markdownId={`skill-${id}`}
              onRemoved={onRemoved}
              onRetried={() => {
                disclosureRef.current
                  ?.querySelector<HTMLButtonElement>("button[aria-expanded]")
                  ?.focus();
              }}
            />
          </Disclosure>
        </div>
      )}
      {skill.source === "agent" ? (
        <ConfirmDialog
          open={confirmingDelete}
          onOpenChange={setConfirmingDelete}
          finalFocus={menu.triggerRef}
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
      <StatusMessage ref={feedbackRef} tone="error">
        {failed ? <Trans>Could not delete the skill. Try again.</Trans> : null}
      </StatusMessage>
    </ItemCard>
  );
}

function SkillInstructions({
  skill,
  markdownId,
  onRemoved,
  onRetried,
}: {
  skill: SkillDto;
  markdownId: string;
  onRemoved: (removal: Removal) => void;
  onRetried: () => void;
}) {
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: [...skillsQueryKey, skill.source, skill.name],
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
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });

  async function retryDetail() {
    const result = await detail.refetch();
    if (!result.isError) onRetried();
  }

  return (
    <div className="flex flex-col gap-3 text-sm">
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
        <SkillDetail detail={detail.data} markdownId={markdownId} />
      )}
    </div>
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
          <ItemSubheading>
            <Trans>Other files</Trans>
          </ItemSubheading>
          <ul className="flex flex-col font-mono text-xs text-muted-foreground">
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
