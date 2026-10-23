import { Select } from "@base-ui/react/select";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";

import type {
  ModelProviderDto,
  ModelProviderId,
} from "@/definitions/models.defn";

import { ProviderIcon } from "./ProviderIcon";

export type ProviderChoice = Pick<ModelProviderDto, "id" | "name">;

export function ProviderSelect({
  id,
  providers,
  value,
  placeholder,
  noneLabel,
  disabled = false,
  onChange,
}: {
  id: string;
  providers: ProviderChoice[];
  value: ModelProviderId | null;
  placeholder: string;
  noneLabel?: string;
  disabled?: boolean;
  onChange: (provider: ModelProviderId | null) => void;
}) {
  const items: { value: ModelProviderId | null; label: string }[] = [
    ...(noneLabel === undefined ? [] : [{ value: null, label: noneLabel }]),
    ...providers.map((provider) => ({
      value: provider.id,
      label: provider.name,
    })),
  ];

  return (
    <Select.Root
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        onChange(next);
      }}
    >
      <Select.Trigger
        id={id}
        className="flex h-10 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:opacity-50"
      >
        <Select.Value placeholder={placeholder}>
          {(selected: ModelProviderId | null) => {
            const provider = providers.find((item) => item.id === selected);
            return provider === undefined ? (
              <span className="truncate text-muted-foreground">
                {selected === null && noneLabel !== undefined
                  ? noneLabel
                  : placeholder}
              </span>
            ) : (
              <span className="flex min-w-0 items-center gap-2">
                <ProviderIcon provider={provider.id} className="size-4" />
                <span className="truncate">{provider.name}</span>
              </span>
            );
          }}
        </Select.Value>
        <Select.Icon>
          <ChevronsUpDownIcon
            aria-hidden
            className="size-4 text-muted-foreground"
          />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner
          className="z-50 outline-none select-none"
          sideOffset={4}
          alignItemWithTrigger={false}
        >
          <Select.Popup className="max-h-[var(--available-height)] min-w-[var(--anchor-width)] overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none">
            <Select.List>
              {items.map((item) => (
                <Select.Item
                  key={item.value ?? "none"}
                  value={item.value}
                  className="grid cursor-default grid-cols-[1rem_1.25rem_1fr] items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none select-none data-highlighted:bg-muted"
                >
                  <Select.ItemIndicator className="col-start-1">
                    <CheckIcon aria-hidden className="size-4" />
                  </Select.ItemIndicator>
                  <span className="col-start-2 flex">
                    {item.value === null ? null : (
                      <ProviderIcon provider={item.value} className="size-4" />
                    )}
                  </span>
                  <Select.ItemText className="col-start-3">
                    {item.label}
                  </Select.ItemText>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
