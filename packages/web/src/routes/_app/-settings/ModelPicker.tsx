import { Combobox } from "@base-ui/react/combobox";
import { Trans, useLingui } from "@lingui/react/macro";
import { CheckIcon, ChevronDownIcon } from "lucide-react";

import type { ModelDto } from "@/definitions/models.defn";

export function ModelPicker({
  id,
  models,
  value,
  disabled,
  describedBy,
  onChange,
}: {
  id: string;
  models: ModelDto[];
  value: ModelDto | null;
  disabled: boolean;
  describedBy?: string;
  onChange: (model: ModelDto | null) => void;
}) {
  const { t } = useLingui();

  return (
    <Combobox.Root
      items={models}
      value={value}
      disabled={disabled}
      autoHighlight
      itemToStringLabel={(model: ModelDto) => model.name}
      itemToStringValue={(model: ModelDto) => model.id}
      isItemEqualToValue={(item: ModelDto, selected: ModelDto) =>
        item.id === selected.id
      }
      filter={(model: ModelDto, query: string) => {
        const needle = query.trim().toLowerCase();
        return (
          needle === "" ||
          model.name.toLowerCase().includes(needle) ||
          model.id.toLowerCase().includes(needle)
        );
      }}
      onValueChange={(next) => {
        onChange(next);
      }}
    >
      <Combobox.InputGroup className="relative flex h-10 items-center rounded-lg border border-input bg-card focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-disabled:opacity-50">
        <Combobox.Input
          id={id}
          aria-describedby={describedBy}
          placeholder={t`Search models`}
          className="h-full min-w-0 flex-1 rounded-lg bg-transparent ps-3 pe-10 text-base outline-none"
        />
        <Combobox.Trigger
          aria-label={t`Show models`}
          className="absolute end-0 flex h-full w-10 items-center justify-center text-muted-foreground outline-none"
        >
          <ChevronDownIcon aria-hidden className="size-4" />
        </Combobox.Trigger>
      </Combobox.InputGroup>
      <Combobox.Portal>
        <Combobox.Positioner className="z-50 outline-none" sideOffset={4}>
          <Combobox.Popup className="w-[var(--anchor-width)] max-w-[var(--available-width)] rounded-lg bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10">
            <Combobox.Empty>
              <p className="p-3 text-sm text-muted-foreground">
                <Trans>No models match.</Trans>
              </p>
            </Combobox.Empty>
            <Combobox.List className="max-h-[min(22rem,var(--available-height))] scroll-py-1 overflow-y-auto overscroll-contain p-1 outline-none data-empty:p-0">
              {(model: ModelDto) => (
                <Combobox.Item
                  key={model.id}
                  value={model}
                  className="grid cursor-default grid-cols-[1rem_1fr] items-start gap-2 rounded-md px-2 py-1.5 text-sm outline-none select-none data-highlighted:bg-muted"
                >
                  <Combobox.ItemIndicator className="col-start-1 mt-0.5">
                    <CheckIcon aria-hidden className="size-4" />
                  </Combobox.ItemIndicator>
                  <span className="col-start-2 flex min-w-0 flex-col">
                    <span className="break-words">{model.name}</span>
                    <span className="font-mono text-xs break-all text-muted-foreground">
                      {model.id}
                    </span>
                  </span>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
