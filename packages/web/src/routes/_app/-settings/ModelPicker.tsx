import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { CheckIcon, SearchIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import type { ModelDto } from "@/definitions/models.defn";

export function ModelPicker({
  models,
  value,
  disabled,
  onChange,
  error,
}: {
  models: ModelDto[];
  value: ModelDto | null;
  disabled: boolean;
  onChange: (model: ModelDto) => void;
  error: string | null;
}) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const group = useId();
  const errorId = useId();
  const current = useRef<HTMLLabelElement>(null);
  useEffect(() => {
    current.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  const needle = query.trim().toLowerCase();
  const matches = models.filter(
    (item) =>
      item.name.toLowerCase().includes(needle) ||
      item.id.toLowerCase().includes(needle),
  );
  const count = models.length;
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-1.5"
      disabled={disabled}
      aria-invalid={error !== null}
      aria-describedby={error ? errorId : undefined}
    >
      <legend className="pb-1.5 text-sm font-medium">
        <Trans>Model</Trans>
      </legend>
      <div className="flex flex-col rounded-md border border-input">
        <label className="flex h-9 items-center gap-2 border-b px-2.5 focus-within:ring-3 focus-within:ring-ring/50 pointer-coarse:h-11">
          <SearchIcon aria-hidden className="size-4 text-muted-foreground" />
          <input
            type="search"
            aria-label={t`Search models`}
            placeholder={t`Search ${count} models`}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground pointer-coarse:text-base"
          />
        </label>
        <div className="max-h-64 overflow-y-auto p-1">
          {matches.length === 0 ? (
            <p role="status" className="px-2 py-3 text-sm">
              <Trans>No models match.</Trans>
            </p>
          ) : (
            matches.map((model) => {
              const selected = model.id === value?.id;
              return (
                <label
                  key={model.id}
                  ref={selected ? current : null}
                  className={cn(
                    "relative flex w-full items-center gap-3 rounded-sm px-2 py-1.5 text-start text-sm hover:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-ring pointer-coarse:min-h-11",
                    selected && "bg-accent",
                  )}
                >
                  <input
                    type="radio"
                    name={group}
                    value={model.id}
                    checked={selected}
                    onChange={() => {
                      onChange(model);
                    }}
                    className="absolute inset-0 size-full cursor-pointer opacity-0"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="wrap-anywhere">{model.name}</span>
                    <span className="font-mono text-xs break-all text-muted-foreground">
                      {model.id}
                    </span>
                  </span>
                  {selected && (
                    <CheckIcon aria-hidden className="size-4 shrink-0" />
                  )}
                </label>
              );
            })
          )}
        </div>
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}
