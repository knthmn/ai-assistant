import { Trans, useLingui } from "@lingui/react/macro";

export function ThreadTitle({ title }: { title: string }) {
  return title === "" ? (
    <span className="text-muted-foreground">
      <Trans>Unnamed thread</Trans>
    </span>
  ) : (
    title
  );
}

export function UnreadDot() {
  const { t } = useLingui();
  return (
    <span
      role="img"
      aria-label={t`Unread`}
      className="inline-block size-2 shrink-0 rounded-full bg-primary"
    />
  );
}
