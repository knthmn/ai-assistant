# Copied code

Source: [`earendil-works/pi-claude-code`](https://github.com/earendil-works/pi-claude-code) at commit `70abb65`, `src/`. License: MIT (see `LICENSE`).

pi-claude-code sends pi-ai model requests through the Claude Code CLI (`claude -p`). It is not published on npm, so the app keeps a copy with the local changes below. `server/models/claudeCode.ts` builds the `claude-code` provider with `claudeCodeProvider()` from `factory.ts`.

## Files

- `billing.ts`
- `claude-cli.ts`
- `env.ts`
- `factory.ts`
- `inert-mcp.ts`
- `model-catalog.ts`
- `native-types.ts`
- `request-filters.ts`
- `stream.ts`
- `transcript.ts`
- `turn-relay.ts`

Not copied: `index.ts` and `provider.ts` (pi coding agent glue), and the tests.

## Local changes

- Sources compile under `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noUncheckedIndexedAccess` and `noImplicitOverride`, without `@ts-nocheck`.
- `request-filters.ts` (new): `withoutUserEmailContext` removes the "# userEmail" section Claude Code adds when signed in with `claude auth login`; `withoutEnvironmentSections` removes "# Environment" and "# Environment update" sections. They read the system prompt, text blocks and the reminders at the end of tool results.
- `turn-relay.ts`: runs the request filters on each raw request before it records `originalRequestBody`, and again after `transformRequest`. `claude-cli.ts` filters stored `initialUserPrefix` and `initialSystemMessages` before returning them, so filtered text is not stored.
- `factory.ts` (new): `claudeCodeProvider()` builds a pi-ai provider that passes the request OAuth token in `CLAUDE_CODE_OAUTH_TOKEN`, sets `CLAUDE_CONFIG_DIR`, runs `claude` in an empty folder (default `<configDir>/workspace`, mode 0700), passes only `inheritedEnvironment()`, applies both filters and refuses usage credits. `anthropicSubscriptionOAuth()` returns pi-ai Anthropic sign-in without its API-key method.
- `claude-cli.ts`: `inheritedEnvironment()` allowlist; options `baseEnv`, `requestFilters`, `allowUsageCredits` and `hints` (install and login texts); the inert MCP server is the string `INERT_MCP_SOURCE` (`inert-mcp.ts`) written to each request temp folder, replacing `inert-mcp.mjs`; the history hash is compared in constant time; `getClaudeUsage()` runs `claude -p /usage`.
- `stream.ts`: `streamClaudeCode()` takes a `ClaudeCodeTransport` argument with these options.
- `transcript.ts`, `model-catalog.ts`: with thinking off, models whose `thinkingLevelMap.off` is null (Opus 5.5, Sonnet 5.5, Fable 5.1) get no thinking field, others get `disabled`; the fallback catalog is the model list Claude Code 2.1.309 reports.
- `billing.ts`, `inert-mcp.ts`, `claude-cli.ts`: texts no longer name Pi.

## Updating

1. Diff the copied files against a newer upstream `src/` and carry these changes over.
2. Update the commit at the top of this file.
3. Run `vp check`, `vp test`, and one Test of the Claude provider in Settings with a real sign-in.
