const MAX_ENDING_LENGTH = 12;

export function FileName({ name }: { name: string }) {
  const dot = name.lastIndexOf(".");
  const split =
    dot > 0 && name.length - dot <= MAX_ENDING_LENGTH ? dot : name.length;
  return (
    <span title={name} className="min-w-0 flex-1">
      <span className="sr-only">{name}</span>
      <span aria-hidden className="flex whitespace-pre">
        <span className="truncate">{name.slice(0, split)}</span>
        <span className="shrink-0">{name.slice(split)}</span>
      </span>
    </span>
  );
}
