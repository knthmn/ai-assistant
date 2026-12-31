import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLinkIcon, Undo2Icon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { LoadState, StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldHelp,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { textLinkClass } from "@/components/ui/text-link";
import type {
  WebSearchProvider,
  WebSettingsDto,
  WebSettingsUpdateInput,
} from "@/definitions/webSettings.defn";
import { client } from "@/lib/orpc";

import { SettingsSection } from "./SettingsList";

const queryKey = ["webSettings"] as const;

export function WebSettingsSection() {
  const settings = useQuery({
    queryKey,
    queryFn: () => client.webSettings.get(),
  });

  if (settings.data === undefined) {
    return (
      <WebSearchSection>
        <LoadState
          failed={settings.isError && !settings.isFetching}
          onRetry={() => void settings.refetch()}
          loading={<Trans>Loading web search settings…</Trans>}
          error={<Trans>Could not load web search settings. Try again.</Trans>}
        />
      </WebSearchSection>
    );
  }

  return <WebSettingsForm initialSettings={settings.data} />;
}

export function WebSettingsForm({
  initialSettings,
}: {
  initialSettings: WebSettingsDto;
}) {
  const queryClient = useQueryClient();
  const { t } = useLingui();
  const searchProviders: { value: WebSearchProvider; label: string }[] = [
    { value: "exa", label: "Exa" },
    { value: "brave", label: "Brave" },
  ];
  const [provider, setProvider] = useState(initialSettings.provider);
  const [apiKey, setApiKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [feedback, setFeedback] = useState<"saved" | "error" | null>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const submittingRef = useRef(false);
  const mutation = useMutation({
    gcTime: 0,
    mutationFn: (input: WebSettingsUpdateInput) =>
      client.webSettings.update(input),
  });
  const configured = initialSettings.configured[provider];

  function clearDraft(nextProvider: WebSearchProvider) {
    setProvider(nextProvider);
    setApiKey("");
    setRemoveKey(false);
    setFeedback(null);
    mutation.reset();
  }

  async function save() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setFeedback(null);

    try {
      const input: WebSettingsUpdateInput = {
        provider,
        ...(apiKey.trim().length === 0 ? {} : { apiKey: apiKey.trim() }),
        ...(removeKey ? { removeKey: true } : {}),
      };
      const updated = await mutation.mutateAsync(input);
      queryClient.setQueryData(queryKey, updated);
      setApiKey("");
      setRemoveKey(false);
      setFeedback("saved");
    } catch {
      flushSync(() => {
        setFeedback("error");
      });
      feedbackRef.current?.focus();
    } finally {
      mutation.reset();
      submittingRef.current = false;
    }
  }

  const keyDescriptionId = `${provider}-key-description`;
  const removeNoticeId = `${provider}-key-remove-notice`;

  return (
    <WebSearchSection>
      <form
        className="flex flex-col gap-4 border-t pt-4 md:max-w-md pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_input]:h-11"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field>
          <FieldLabel htmlFor="web-search-provider">
            <Trans>Search with</Trans>
          </FieldLabel>
          <Select
            name="web-search-provider"
            items={searchProviders}
            value={provider}
            disabled={mutation.isPending}
            onValueChange={(next) => {
              if (next !== null) clearDraft(next);
            }}
          >
            <SelectTrigger id="web-search-provider">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {searchProviders.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field>
          <FieldLabel htmlFor="web-search-api-key">
            {provider === "exa" ? (
              <Trans>Exa API key (optional)</Trans>
            ) : (
              <Trans>Brave API key</Trans>
            )}
          </FieldLabel>
          <FieldHelp id={keyDescriptionId}>
            {configured ? (
              <Trans>A key is saved. Leave this blank to keep it.</Trans>
            ) : provider === "exa" ? (
              <Trans>
                Without a key, Exa search is free with rate limits. Add a key
                for higher limits.
              </Trans>
            ) : (
              <Trans>Brave search needs an API key.</Trans>
            )}
          </FieldHelp>
          <div className="flex gap-2">
            <Input
              id="web-search-api-key"
              name="web-search-api-key"
              type="password"
              value={apiKey}
              placeholder={configured && !removeKey ? "••••••••" : undefined}
              disabled={mutation.isPending || removeKey}
              aria-describedby={
                removeKey
                  ? `${keyDescriptionId} ${removeNoticeId}`
                  : keyDescriptionId
              }
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1"
              onChange={(event) => {
                setApiKey(event.target.value);
                setFeedback(null);
                mutation.reset();
              }}
            />
            {configured ? (
              <Button
                type="button"
                variant="outline"
                size="lg"
                aria-label={removeKey ? t`Keep saved key` : t`Remove saved key`}
                disabled={mutation.isPending}
                onClick={() => {
                  setRemoveKey((current) => !current);
                  setApiKey("");
                  setFeedback(null);
                  mutation.reset();
                }}
              >
                {removeKey ? (
                  <>
                    <Undo2Icon aria-hidden />
                    <Trans>Keep</Trans>
                  </>
                ) : (
                  <>
                    <XIcon aria-hidden />
                    <Trans>Remove</Trans>
                  </>
                )}
              </Button>
            ) : null}
          </div>
          {removeKey ? (
            <FieldError id={removeNoticeId}>
              <Trans>The saved key will be removed when you save.</Trans>
            </FieldError>
          ) : null}
          <ProviderLinks provider={provider} />
        </Field>

        <div className="flex flex-col items-start gap-3">
          <Button
            type="submit"
            aria-label={t`Save web search settings`}
            isPending={mutation.isPending}
          >
            <Trans>Save</Trans>
          </Button>
          <StatusMessage
            ref={feedbackRef}
            tone={feedback === "error" ? "error" : "muted"}
          >
            {feedback === "saved" ? (
              <Trans>Web search settings saved.</Trans>
            ) : feedback === "error" ? (
              <Trans>Could not save web search settings. Try again.</Trans>
            ) : null}
          </StatusMessage>
        </div>
      </form>
    </WebSearchSection>
  );
}

function WebSearchSection({ children }: { children: ReactNode }) {
  return (
    <SettingsSection title={<Trans>Web search</Trans>}>
      {children}
    </SettingsSection>
  );
}

function ProviderLinks({ provider }: { provider: WebSearchProvider }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {provider === "exa" ? (
        <ProviderLink href="https://dashboard.exa.ai/api-keys">
          <Trans>Manage Exa API keys</Trans>
        </ProviderLink>
      ) : (
        <>
          <ProviderLink href="https://api.search.brave.com/app/keys">
            <Trans>Manage Brave API keys</Trans>
          </ProviderLink>
          <ProviderLink href="https://api-dashboard.search.brave.com/app/documentation">
            <Trans>Read the Brave Search API documentation</Trans>
          </ProviderLink>
        </>
      )}
    </div>
  );
}

function ProviderLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={textLinkClass}>
      {children}
      <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
    </a>
  );
}
