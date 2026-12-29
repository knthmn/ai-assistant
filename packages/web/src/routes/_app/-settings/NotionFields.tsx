import { Trans, useLingui } from "@lingui/react/macro";
import { type ReactNode, type RefObject, useId } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

import { OutsideLink } from "./connectionProviders";
import { Attention } from "./SettingsDialog";

const portal = "https://app.notion.com/developers/connections";
export type TokenProblem =
  | "rejected"
  | "personal"
  | "unavailable"
  | "other"
  | { existing: string; open: () => void };

export function NotionPortalLink({ children }: { children: ReactNode }) {
  return <OutsideLink href={portal}>{children}</OutsideLink>;
}
export function NotionSteps() {
  const { t } = useLingui();
  return (
    <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm">
      <li>
        <Trans>
          <NotionPortalLink>Create an internal connection</NotionPortalLink>{" "}
          with an API token. You must be a workspace owner.
        </Trans>
      </li>
      <li>{t`In Content access, choose the pages and databases to share. Subpages are included.`}</li>
      <li>{t`In Configuration, allow reading content and comments. For Change, also allow inserting and updating content, and inserting comments.`}</li>
      <li>{t`Copy the API token from Configuration.`}</li>
    </ol>
  );
}
export function ReplaceSteps({
  name,
  workspace,
}: {
  name: string;
  workspace: string;
}) {
  return (
    <p className="text-sm">
      <Trans>
        <NotionPortalLink>In Notion</NotionPortalLink>, open the connection for{" "}
        {name} in the workspace {workspace} and copy the API token from
        Configuration.
      </Trans>
    </p>
  );
}
export function TokenField({
  input,
  initial,
  problem,
  onEdit,
  onAdd,
}: {
  input: RefObject<HTMLInputElement | null>;
  initial: string;
  problem: TokenProblem | null;
  onEdit: (filled: boolean) => void;
  onAdd: () => void;
}) {
  const { t } = useLingui();
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{t`API token`}</FieldLabel>
      <Input
        id={id}
        type="password"
        ref={input}
        defaultValue={initial}
        autoComplete="new-password"
        data-1p-ignore
        data-bwignore
        data-lpignore="true"
        required
        aria-invalid={problem !== null && problem !== "unavailable"}
        aria-describedby={problem === null ? undefined : `${id}-problem`}
        onChange={(event) => {
          onEdit(event.target.value.trim() !== "");
        }}
      />
      {problem !== null && (
        <div role="alert" id={`${id}-problem`}>
          <Attention danger>
            <Problem problem={problem} onAdd={onAdd} />
          </Attention>
        </div>
      )}
    </Field>
  );
}
function Problem({
  problem,
  onAdd,
}: {
  problem: TokenProblem;
  onAdd: () => void;
}) {
  const { t } = useLingui();
  if (problem === "rejected")
    return t`Notion rejected this token. Copy it again.`;
  if (problem === "personal")
    return t`This is a personal access token. Use the API token of an internal connection.`;
  if (problem === "unavailable")
    return t`Could not check the token with Notion. Try again.`;
  const other = problem === "other";
  const name = other ? "" : problem.existing;
  return (
    <>
      {other
        ? t`This token belongs to another Notion connection.`
        : t`This Notion connection is already added.`}{" "}
      <Button
        type="button"
        variant="link"
        className="h-auto p-0 text-destructive underline"
        onClick={other ? onAdd : problem.open}
      >
        {other ? t`Add it as a new connection` : t`Open ${name}`}
      </Button>
    </>
  );
}
