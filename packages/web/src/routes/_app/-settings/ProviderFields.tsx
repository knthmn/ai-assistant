import { Trans } from "@lingui/react/macro";
import { useId } from "react";

import { StatusMessage } from "@/components/layout/status";
import {
  Field,
  FieldError,
  FieldHelp,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { ProviderTestDto } from "@/definitions/models.defn";

export function ApiKeyField({
  id,
  invalid = false,
  form,
  name,
  value,
  saved,
  replacesSignIn = false,
  optional = false,
  replacedAddress = false,
  disabled,
  onChange,
}: {
  id?: string;
  invalid?: boolean;
  form: string;
  name: string;
  value: string;
  saved: boolean;
  replacesSignIn?: boolean;
  optional?: boolean;
  replacedAddress?: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const helpId = useId();
  const errorId = useId();
  return (
    <Field>
      <FieldLabel htmlFor={inputId}>
        <Trans>{name} API key</Trans>
      </FieldLabel>
      <FieldHelp id={helpId}>
        {saved ? (
          <Trans>A key is saved. Leave this blank to keep it.</Trans>
        ) : replacedAddress ? (
          <Trans>
            The address changed, so the saved key is not sent there. Enter the
            key again, or leave this blank to save the endpoint without a key.
          </Trans>
        ) : replacesSignIn ? (
          <Trans>Saving a key replaces the ChatGPT sign-in.</Trans>
        ) : optional ? (
          <Trans>
            Optional. Leave this blank when the endpoint needs no key. The key
            is stored on the server only.
          </Trans>
        ) : (
          <Trans>The key is stored on the server only.</Trans>
        )}
      </FieldHelp>
      <Input
        id={inputId}
        form={form}
        type="password"
        value={value}
        placeholder={saved ? "••••••••" : undefined}
        aria-describedby={invalid ? `${helpId} ${errorId}` : helpId}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {invalid ? (
        <FieldError id={errorId}>
          <Trans>The key is too long.</Trans>
        </FieldError>
      ) : null}
    </Field>
  );
}

export function TestResult({ test }: { test: ProviderTestDto | null }) {
  if (test === null) return <StatusMessage>{null}</StatusMessage>;
  if (test.ok) {
    const model = test.model;
    const seconds = (test.durationMs / 1000).toFixed(1);
    return (
      <StatusMessage>
        <Trans>
          The test worked: {model} answered in {seconds} s.
        </Trans>
      </StatusMessage>
    );
  }
  const model = test.model;
  const message = test.message;
  return (
    <StatusMessage tone="error">
      {model === null ? (
        <Trans>The test failed: {message}</Trans>
      ) : (
        <Trans>
          The test with {model} failed: {message}
        </Trans>
      )}
    </StatusMessage>
  );
}
