import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
    <Select
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        onChange(next);
      }}
    >
      <SelectTrigger id={id}>
        <SelectValue placeholder={placeholder}>
          {(selected: ModelProviderId | null) => {
            const provider = providers.find((item) => item.id === selected);
            return provider === undefined ? (
              <span className="truncate text-muted-foreground">
                {selected === null && noneLabel !== undefined
                  ? noneLabel
                  : placeholder}
              </span>
            ) : (
              <>
                <ProviderIcon provider={provider.id} className="size-4" />
                <span className="truncate">{provider.name}</span>
              </>
            );
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {items.map((item) => (
          <SelectItem key={item.value ?? "none"} value={item.value}>
            {item.value === null ? null : (
              <ProviderIcon provider={item.value} className="size-4" />
            )}
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
