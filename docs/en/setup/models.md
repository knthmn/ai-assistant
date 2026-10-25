---
title: Model providers
description: How to connect model providers, choose the primary and fallback models, and what the privacy options do.
order: 4
---

# Model providers

Set up the models in Settings > General. Under Model providers, Add provider opens a dialog for the API key or the sign-in and the privacy options; the ⋯ button of a provider opens the same dialog to change or delete it. Test sends a short request to the primary or fallback model of that provider, or to its cheapest model, with the values in the dialog. Under Models, choose the provider, the model and the thinking level of the primary model and, optionally, of a fallback model. The chat shows a notice until the primary model is usable. A change applies from the next model request; a subagent changes at its next instruction.

When a request to the primary model fails before it returns any content, the assistant sends the same request to the fallback model and keeps using the fallback for {{models.fallbackCooldown}}, then tries the primary again. Any error counts except a context overflow (the compaction handles that) and a cancelled request. An error after the answer started is not switched; the normal retries apply. Settings shows while the fallback is in use, and the server logs each switch.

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

## Claude Code

The person who runs the server installs [Claude Code](https://code.claude.com/docs/en/setup) on it, for example with `npm install -g @anthropic-ai/claude-code`, or sets `CLAUDE_PATH` to the `claude` program. Settings warns when the server cannot find it. Each model request to Claude runs `claude -p`:

- `claude` gets the access token of the sign-in and its own config folder, `local/claude`. `claude auth login` and `~/.claude` are not used.
- `claude` gets only `PATH`, `HOME`, the temporary folder and locale variables from the server environment, so server secrets do not reach it.
- Claude Code runs no tools. The assistant's tools are listed to the model, and each tool call returns to the assistant.
- `claude` runs in an empty folder, `local/claude/workspace`. The server removes the environment description that Claude Code adds (working directory, git state, platform, shell) before the request reaches Anthropic.
- A turn that Claude Code bills to usage credits instead of the plan fails with an error.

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
- Claude Code itself. It runs on the server with the access token and its own config folder, and an update of Claude Code can change what it sends.
