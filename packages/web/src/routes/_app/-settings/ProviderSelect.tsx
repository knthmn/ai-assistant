import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { ProviderIcon } from "./ProviderIcon";

export type ProviderChoice<T extends string = string> = {
  id: T;
  name: string;
};

export function ProviderSelect<T extends string>({
  id,
  providers,
  value,
  placeholder,
  disabled = false,
  onChange,
}: {
  id: string;
  providers: ProviderChoice<T>[];
  value: T | null;
  placeholder: string;
  disabled?: boolean;
  onChange: (provider: T) => void;
}) {
  const items = providers.map((provider) => ({
    value: provider.id,
    label: provider.name,
  }));

  return (
    <Select
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger id={id}>
        <SelectValue placeholder={placeholder}>
          {(selected: T | null) => {
            const provider = providers.find((item) => item.id === selected);
            return provider === undefined ? (
              <span className="truncate text-muted-foreground">
                {placeholder}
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
          <SelectItem key={item.value} value={item.value}>
            <ProviderIcon provider={item.value} className="size-4" />
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
