# Copied code

Source: [`earendil-works/pi-claude-code`](https://github.com/earendil-works/pi-claude-code) at commit `d5b5e04`, `src/`. License: MIT (see `LICENSE`).

pi-claude-code sends pi-ai model requests through the Claude Code CLI (`claude -p`). It is not published on npm, so the app keeps a copy with the local changes below. `server/models/claudeCode.ts` builds the `claude-code` provider with `claudeCodeProvider()` from `factory.ts`. App behavior is set there through options, not by changing these files.

Keep these files as close to upstream as possible. Make only the changes listed below.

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

- Upstream asks for `@earendil-works/pi-ai` `^1.5.0`; the app still uses `1.3.0`. The copied code compiles against it without changes.
- Sources compile under `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noUncheckedIndexedAccess` and `noImplicitOverride`, without `@ts-nocheck`.
- `request-filters.ts` (new): `withoutUserEmailContext` removes the "# userEmail" section Claude Code adds when signed in with `claude auth login`; `withoutEnvironmentSections` removes "# Environment" and "# Environment update" sections. They read the system prompt, text blocks and the reminders at the end of tool results.
- `turn-relay.ts`: records `originalRequestBody` after the request filters. `transformRequest` gets the unfiltered request, because it matches the request to the history, and its result is filtered before it is forwarded. `claude-cli.ts` filters stored `initialSystemMessages` before returning them, so filtered text is not stored.
- `factory.ts` (new): `claudeCodeProvider()` builds a pi-ai provider that passes the request OAuth token in `CLAUDE_CODE_OAUTH_TOKEN`, sets `CLAUDE_CONFIG_DIR`, runs `claude` in an empty folder (default `<configDir>/workspace`, mode 0700), passes only `inheritedEnvironment()`, applies both filters and refuses usage credits. `anthropicSubscriptionOAuth()` returns pi-ai Anthropic sign-in without its API-key method.
- `claude-cli.ts`: `inheritedEnvironment()` allowlist; options `baseEnv`, `requestFilters`, `allowUsageCredits` and `hints` (install and login texts); the inert MCP server is the string `INERT_MCP_SOURCE` (`inert-mcp.ts`) written to each request temp folder, replacing `inert-mcp.mjs`; the history hash is compared in constant time.
- `stream.ts`: `streamClaudeCode()` takes a `ClaudeCodeTransport` argument with these options.
- `model-catalog.ts`: the fallback catalog is the model list Claude Code 2.1.309 reports, so model IDs saved earlier keep resolving. The `sonnet` and `haiku` aliases resolve to `claude-sonnet-5-5` and `claude-haiku-5-5`, as in that list.
- `billing.ts`: `usageCreditsChargeError()` takes `mentionSwitch`, so the error names `PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS` only when the caller did not set `allowUsageCredits`.
- `billing.ts`, `inert-mcp.ts`, `claude-cli.ts`: texts no longer name Pi.

## Updating

1. Three-way merge each copied file: the old upstream commit as base, these files as ours, the new upstream `src/` as theirs (`git merge-file`). Keep only the changes listed above.
2. Update the commit at the top of this file.
3. Run upstream's own tests at the new commit, then `vp check`, `vp test`, and one Test of the Claude provider in Settings with a real sign-in.
