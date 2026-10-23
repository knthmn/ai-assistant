import { Trans, useLingui } from "@lingui/react/macro";
import { type ReactNode, useId } from "react";

import { Field, FieldHelp, FieldLabel } from "@/components/settings";
import { NativeSelect } from "@/components/ui/input";
import type { ProviderOptions } from "@/definitions/models.defn";

export type OptionsProvider = keyof ProviderOptions;

export function hasPrivacyOptions(
  provider: string,
): provider is OptionsProvider {
  return (
    provider === "openrouter" ||
    provider === "anthropic" ||
    provider === "openai"
  );
}

export function ProviderOptionsFields({
  options,
  onChange,
  provider,
}: {
  provider: OptionsProvider;
  options: ProviderOptions;
  onChange: (options: ProviderOptions) => void;
}) {
  const { t } = useLingui();

  return (
    <fieldset className="flex flex-col gap-4">
      <legend className="mb-3 text-sm font-semibold">
        <Trans>Privacy</Trans>
      </legend>
      {provider === "openrouter" ? (
        <>
          <RegionSelect
            value={options.openrouter.region}
            choices={[
              { value: "global", label: t`Any region` },
              { value: "eu", label: t`Europe` },
              { value: "us", label: t`United States` },
            ]}
            label={<Trans>Processing region</Trans>}
            help={
              <Trans>
                Europe and the United States keep requests in that region and
                need an OpenRouter Business plan.
              </Trans>
            }
            onChange={(region) => {
              onChange({
                ...options,
                openrouter: { ...options.openrouter, region },
              });
            }}
          />
          <Checkbox
            checked={options.openrouter.zdr}
            label={<Trans>Zero data retention only</Trans>}
            help={
              <Trans>
                Use only endpoints that keep no data. Some models then have no
                endpoint.
              </Trans>
            }
            onChange={(zdr) => {
              onChange({
                ...options,
                openrouter: { ...options.openrouter, zdr },
              });
            }}
          />
          <Checkbox
            checked={options.openrouter.denyDataCollection}
            label={<Trans>No data collection</Trans>}
            help={<Trans>Skip endpoints that store data or train on it.</Trans>}
            onChange={(denyDataCollection) => {
              onChange({
                ...options,
                openrouter: { ...options.openrouter, denyDataCollection },
              });
            }}
          />
        </>
      ) : provider === "anthropic" ? (
        <RegionSelect
          value={options.anthropic.inferenceGeo}
          choices={[
            { value: "global", label: t`Any region` },
            { value: "us", label: t`United States` },
          ]}
          label={<Trans>Inference region</Trans>}
          help={
            <Trans>
              United States keeps inference in the US and costs 1.1 times the
              standard price.
            </Trans>
          }
          onChange={(inferenceGeo) => {
            onChange({ ...options, anthropic: { inferenceGeo } });
          }}
        />
      ) : (
        <RegionSelect
          value={options.openai.region}
          choices={[
            { value: "global", label: t`Any region` },
            { value: "us", label: t`United States` },
            { value: "eu", label: t`Europe` },
          ]}
          label={<Trans>Data residency region</Trans>}
          help={
            <Trans>
              A region works only with an API key of an OpenAI project that has
              data residency in that region.
            </Trans>
          }
          onChange={(region) => {
            onChange({ ...options, openai: { region } });
          }}
        />
      )}
    </fieldset>
  );
}

function Checkbox({
  checked,
  onChange,
  label,
  help,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  help: ReactNode;
}) {
  const id = useId();
  const helpId = useId();
  return (
    <div className="flex items-start gap-2">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        aria-describedby={helpId}
        className="mt-0.5 size-5 shrink-0"
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <div className="flex flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <FieldHelp id={helpId}>{help}</FieldHelp>
      </div>
    </div>
  );
}

function RegionSelect<T extends string>({
  value,
  choices,
  label,
  help,
  onChange,
}: {
  value: T;
  choices: { value: T; label: string }[];
  label: ReactNode;
  help: ReactNode;
  onChange: (value: T) => void;
}) {
  const id = useId();
  const helpId = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <NativeSelect
        id={id}
        value={value}
        aria-describedby={helpId}
        onChange={(event) => {
          onChange(event.target.value as T);
        }}
      >
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </NativeSelect>
      <FieldHelp id={helpId}>{help}</FieldHelp>
    </Field>
  );
}
