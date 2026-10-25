import { Trans, useLingui } from "@lingui/react/macro";

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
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
    <Combobox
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
      <ComboboxInput
        id={id}
        aria-describedby={describedBy}
        placeholder={t`Search models`}
        triggerLabel={t`Show models`}
        disabled={disabled}
        className="w-full"
      />
      <ComboboxContent>
        <ComboboxEmpty>
          <Trans>No models match.</Trans>
        </ComboboxEmpty>
        <ComboboxList>
          {(model: ModelDto) => (
            <ComboboxItem key={model.id} value={model}>
              <span className="flex min-w-0 flex-col">
                <span className="break-words">{model.name}</span>
                <span className="font-mono text-xs break-all text-muted-foreground">
                  {model.id}
                </span>
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
