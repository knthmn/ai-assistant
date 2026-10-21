import { Trans } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLinkIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type {
  WebSearchProvider,
  WebSettingsDto,
  WebSettingsUpdateInput,
} from "@/definitions/webSettings.defn";
import { client } from "@/lib/orpc";

const queryKey = ["webSettings"] as const;

export function WebSettingsSection() {
  const settings = useQuery({
    queryKey,
    queryFn: () => client.webSettings.get(),
  });

  if (settings.data === undefined) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            <Trans>Web search</Trans>
          </CardTitle>
          <CardDescription>
            <Trans>Choose how the assistant searches the web.</Trans>
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div role="status" className="flex flex-col items-start gap-3">
            {settings.isError && !settings.isFetching ? (
              <>
                <p className="text-destructive">
                  <Trans>Could not load web search settings. Try again.</Trans>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void settings.refetch()}
                >
                  <Trans>Try again</Trans>
                </Button>
              </>
            ) : (
              <p className="text-muted-foreground">
                <Trans>Loading web search settings…</Trans>
              </p>
            )}
          </div>
        </CardContent>
      </Card>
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
  const [provider, setProvider] = useState(initialSettings.provider);
  const [apiKey, setApiKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [feedback, setFeedback] = useState<"saved" | "error" | null>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const submittingRef = useRef(false);
  const mutation = useMutation({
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
      submittingRef.current = false;
    }
  }

  const providerName = provider === "exa" ? "Exa" : "Brave";
  const keyDescriptionId = `${provider}-key-description`;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <Trans>Web search</Trans>
        </CardTitle>
        <CardDescription>
          <Trans>Choose how the assistant searches the web.</Trans>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex max-w-xl flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-col gap-2">
            <label htmlFor="web-search-provider" className="font-medium">
              <Trans>Default search provider</Trans>
            </label>
            <select
              id="web-search-provider"
              name="web-search-provider"
              value={provider}
              disabled={mutation.isPending}
              onChange={(event) => {
                clearDraft(event.target.value as WebSearchProvider);
              }}
              className="h-10 rounded-md border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            >
              <option value="exa">Exa</option>
              <option value="brave">Brave</option>
            </select>
            <p className="text-sm text-muted-foreground" role="status">
              {configured ? (
                <Trans>{providerName} API key saved.</Trans>
              ) : provider === "exa" ? (
                <Trans>Exa is ready without an API key.</Trans>
              ) : (
                <Trans>Brave requires an API key.</Trans>
              )}
            </p>
          </div>

          {provider === "exa" ? <ExaNotice /> : <BraveNotice />}

          <div className="flex flex-col gap-2">
            <label htmlFor="web-search-api-key" className="font-medium">
              {provider === "exa" ? (
                <Trans>Exa API key (optional)</Trans>
              ) : (
                <Trans>Brave API key</Trans>
              )}
            </label>
            <p id={keyDescriptionId} className="text-sm text-muted-foreground">
              {configured ? (
                <Trans>Leave this blank to keep the saved key.</Trans>
              ) : provider === "exa" ? (
                <Trans>Leave this blank to use keyless Exa search.</Trans>
              ) : (
                <Trans>Enter a key to enable Brave search.</Trans>
              )}
            </p>
            <input
              id="web-search-api-key"
              name="web-search-api-key"
              type="password"
              value={apiKey}
              disabled={mutation.isPending || removeKey}
              aria-describedby={keyDescriptionId}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setApiKey(event.target.value);
                setFeedback(null);
                mutation.reset();
              }}
              className="h-10 rounded-md border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            />
          </div>

          {configured ? (
            <div className="flex flex-col items-start gap-2">
              <Button
                type="button"
                variant={removeKey ? "outline" : "destructive"}
                disabled={mutation.isPending}
                onClick={() => {
                  setRemoveKey((current) => !current);
                  setApiKey("");
                  setFeedback(null);
                  mutation.reset();
                }}
              >
                {removeKey ? (
                  <Trans>Keep saved key</Trans>
                ) : (
                  <Trans>Remove saved key</Trans>
                )}
              </Button>
              {removeKey ? (
                <p className="text-sm text-destructive">
                  <Trans>The saved key will be removed when you save.</Trans>
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" isPending={mutation.isPending}>
              <Trans>Save web search settings</Trans>
            </Button>
            <p
              ref={feedbackRef}
              tabIndex={feedback === "error" ? -1 : undefined}
              role="status"
              className={
                feedback === "error"
                  ? "text-sm text-destructive outline-none"
                  : "text-sm text-muted-foreground"
              }
            >
              {feedback === "saved" ? (
                <Trans>Web search settings saved.</Trans>
              ) : feedback === "error" ? (
                <Trans>Could not save web search settings. Try again.</Trans>
              ) : null}
            </p>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function ExaNotice() {
  return (
    <div
      role="note"
      className="flex gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-amber-950 dark:text-amber-100"
    >
      <TriangleAlertIcon
        className="mt-0.5 size-5 shrink-0"
        aria-hidden="true"
      />
      <div className="flex flex-col gap-2 text-sm text-pretty">
        <p>
          <Trans>
            Exa works without an API key with free, rate-limited access. Add an
            API key for higher limits.
          </Trans>
        </p>
        <ProviderLink href="https://dashboard.exa.ai/api-keys">
          <Trans>Manage Exa API keys</Trans>
        </ProviderLink>
      </div>
    </div>
  );
}

function BraveNotice() {
  return (
    <div className="flex flex-col gap-2 text-sm text-pretty">
      <p>
        <Trans>
          Brave Search requires an API key, as described in the official API
          documentation.
        </Trans>
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <ProviderLink href="https://api.search.brave.com/app/keys">
          <Trans>Manage Brave API keys</Trans>
        </ProviderLink>
        <ProviderLink href="https://api-dashboard.search.brave.com/app/documentation">
          <Trans>Read the Brave Search API documentation</Trans>
        </ProviderLink>
      </div>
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
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex min-h-6 items-center gap-1 font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring"
    >
      {children}
      <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
    </a>
  );
}
