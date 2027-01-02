---
title: Model providers
description: How to connect model providers and OpenAI-compatible endpoints, choose models and fallbacks for the assistant and agents, and what the privacy options do.
order: 4
---

# Model providers

Set up the models in Settings > Models. Under Providers, Add provider opens a dialog for the API key or the sign-in and the privacy options; the provider name opens the same dialog to change or delete it. Test sends a short request to a tier model of that provider, or to its cheapest model, with the values in the dialog.

## Model choices

Choose a provider, a model and a thinking level for each role. Only Medium is required.

- **Assistant** handles chat and delegates work. It can use the same model as Medium with less thinking.
- **Agents** use Small for repetitive tasks, Medium for normal work and Large for hard problems. The assistant [chooses the tier](../features/agents.md#model-tiers), not the model.

Assistant, Small and Large follow Medium by default. Giving one its own primary model starts it without a fallback. Add a fallback with its own thinking level and a different model or provider. Same as Medium restores the primary, fallback and thinking levels together. Changes take effect on the next request, even in a running conversation.

If the primary fails before returning any content, the same request and context go to the fallback. The assistant and each tier have separate fallback timers, even when they share a model. After {{models.fallbackCooldown}}, the next request tries the primary again. Settings shows active fallbacks. Cancellation, a full context and errors after output starts never trigger a switch. Without a working fallback the normal retries apply.

The provider dialog lists the choices that use it. Deleting a built-in provider removes the login. Its models cannot work until you reconnect, but a fallback elsewhere can still answer. Deleting an endpoint removes its models. Replace any primary on that endpoint before deleting it. A fallback on the deleted endpoint stops working too. Chat shows a setup notice only when the assistant has no usable model.

The assistant and its agents keep their context below {{models.contextBudget}} tokens, or below the context window of their primary or fallback model when that is smaller. A model with a larger window does not get a longer context. When a conversation comes near that size, the app summarizes its older part in the background and keeps the recent messages word for word. The chat still shows the full history.

| Provider                                                                                        | Sign-in                          | Privacy options                                                           |
| ----------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------- |
| Claude (Claude Code)                                                                            | Claude Pro or Max sign-in        | None                                                                      |
| Anthropic                                                                                       | API key                          | Inference region: any or United States (1.1x price)                       |
| OpenAI                                                                                          | API key, or Sign in with ChatGPT | Data residency region (API key only; needs an eligible project)           |
| OpenAI Codex (legacy)                                                                           | Browser or device code           | None                                                                      |
| OpenRouter                                                                                      | API key                          | Region (Europe and US need a Business plan), ZDR only, no data collection |
| Google, DeepSeek, Moonshot AI, Z.AI, MiniMax, Mistral, xAI, Groq, Cerebras, Together, Fireworks | API key                          | None                                                                      |

- Claude (Claude Code) uses a Claude Pro or Max plan through the Claude Code CLI, which must be installed on the server (see [Claude Code](#claude-code)). The sign-in shows a code on the Claude page: paste it into the dialog.
- OpenRouter uses ZDR only and no data collection by default. Requests fail when no endpoint of the model meets them.
- Sign in with ChatGPT uses a ChatGPT Go, Plus or Pro plan through OpenAI's sign-in for open-source and self-hosted apps. The redirect goes to `http://127.0.0.1:1455`, which does not load on a remote server: paste the final address into the dialog. The server keeps a host ID for this install in `models.json`.
- The legacy Codex login uses the ChatGPT Codex service and can stop working at any time. Its browser sign-in redirects to `http://localhost:1455`; on a remote server, paste that address into the dialog as with ChatGPT. The device code sign-in needs no pasting.
- OpenAI keeps one login: an API key replaces a ChatGPT sign-in and the other way around.
- The assistant uses only the stored credentials. It ignores provider environment variables such as `ANTHROPIC_API_KEY`.

If the assistant does not answer, the server logs a warning with the reason, for example a missing credential.

## Refresh the model lists

The app comes with a model list for each provider. Refresh models, next to Add provider, loads the current lists of all providers that are set up. Nothing else starts a refresh. The lists are kept after a restart or an app update.

- Each provider shows its own result: the new models, or why the check failed. A failed check keeps the previous list. Refresh models tries every provider again.
- The lists of all providers except Claude (Claude Code) come from `pi.dev`. The app sends only the provider name and the version of its model library, never a key, an account or the models you chose. Built-in models stay available when a list omits them. Models that this app version cannot run are skipped and named.
- Claude Code reports the models and thinking levels of the signed-in account. Prices and limits come from `pi.dev`, then from the built-in list. A model without them has incomplete details and cannot be chosen. A new sign-in keeps the list until the next refresh; deleting the provider deletes it.
- OpenAI-compatible endpoints are not included. Use Load models in the endpoint.

A listed model can still be unavailable to your account. The ⋯ button of a provider shows the last check and all names.

A refresh never changes the models you chose. When a list no longer has a chosen model or its thinking level, Settings shows a warning, the choice stays, and you cannot choose it again elsewhere.

Claude is stricter, because a name such as `opus` can move to a newer model. The choice stays on its original model while Claude Code still lists that model with the same thinking levels. Otherwise the choice is blocked: its requests fail, and the assistant or agent uses its fallback. Without a usable fallback, it cannot answer until you choose again.

## Claude Code

The person who runs the server installs [Claude Code](https://code.claude.com/docs/en/setup) on it, for example with `npm install -g @anthropic-ai/claude-code`, or sets `CLAUDE_PATH` to the `claude` program. Settings warns when the server cannot find it. Each model request to Claude runs `claude -p`:

- `claude` gets the access token of the sign-in and its own config folder, `local/claude`. `claude auth login` and `~/.claude` are not used.
- `claude` gets only `PATH`, `HOME`, the temporary folder and locale variables from the server environment, so server secrets do not reach it.
- Claude Code runs no tools. The assistant's tools are listed to the model, and each tool call returns to the assistant.
- `claude` runs in an empty folder, `local/claude/workspace`.
- Claude Code adds an environment description (working directory, git state, platform, shell) and, when it knows the account, a reminder with the account's email address. The server removes both from each request before it reaches Anthropic, also where Claude Code appends them to a tool result. The removed text is not stored in the assistant's transcript.
- A turn that Claude Code bills to usage credits instead of the plan fails with an error.

## OpenAI-compatible endpoints

An endpoint connects a server that has the OpenAI chat completions API, for example Ollama, vLLM, LM Studio, llama.cpp, LiteLLM or a company gateway. In Add provider, choose OpenAI-compatible endpoint:

- **Name**: shown in the provider and model lists. Each endpoint needs its own name.
- **Base URL**: the address that `/chat/completions` and `/models` are relative to, usually ending in `/v1`, for example `http://192.168.1.10:11434/v1` for Ollama. Use `http` or `https`, without a query or a user name. Private and local addresses work.
- **API key**: optional. Without a key, the assistant sends the placeholder key `unused`, which local servers ignore. The saved key goes only to the origin (scheme, host and port) of the saved base URL: when you save another origin without entering the key again, the key is removed, and Test and Load models do not send it there.
- **Models**: at least one, at most {{models.endpointModelsMax}} per endpoint. Load models reads the IDs from the endpoint's `/models` list (at most {{models.endpointListMaxSize}}, {{models.endpointListTimeout}} to answer); choose an ID to add it. For each model, enter the context window ({{models.endpointContextMin}} to {{models.endpointContextMax}} tokens, default {{models.endpointDefaultContext}}), the maximum output (default {{models.endpointDefaultMaxTokens}}), whether it accepts images, and whether it supports thinking (then the thinking level is sent as the reasoning effort).

The server can have at most {{models.endpointsMax}} endpoints. Test sends a short request to the first model in the list with the values in the dialog. The models of an endpoint can be the primary or the fallback model for the assistant or any tier. Endpoints have no privacy options.

- In Docker, `localhost` is the container itself. Use the address of the host, for example `host.docker.internal` where the Docker setup provides it.
- Enter the context window that the server really uses. Ollama uses a small context by default; set `num_ctx` (or `OLLAMA_CONTEXT_LENGTH`) and enter the same value. A larger value than the real one makes long conversations fail, because the assistant compacts the conversation too late.

## Security

### What it protects against

- Credentials from the environment or other files. The assistant uses only the credentials stored in Settings.
- Keys in the browser. Key fields are write-only, and Test runs on the server.
- Data retention at OpenRouter by default, and data outside the selected region where a provider offers a region.

### What it does not protect against

- The provider sees every prompt, tool result and message. Redaction removes only exact secret values.
- Privacy options that the provider does not honor. The app only sends them.
- A second provider. The fallback model gets the same conversation, with the rules of its provider.
- Copies of `persist/`. `auth.json` holds the credentials in plain JSON (mode `0600`) and is backed up with `persist/`.
- A sign-in method that the provider changes or ends, such as the legacy Codex login.
- An endpoint over `http`. The key and every prompt travel in plain text; use `https` or a trusted network.
- The operator of an endpoint. It sees every prompt, as any provider does.
- Requests from the server to the address of an endpoint. A signed-in user can point an endpoint at any address the server reaches, including local services.
- Claude Code itself. It runs on the server with the access token and its own config folder, and an update of Claude Code can change what it sends.
