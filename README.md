# AI Assistant

A self-hosted personal AI assistant.

## Packages

| Package                           | Description                 |
| --------------------------------- | --------------------------- |
| [@ai-assistant/web](packages/web) | Web application — port 3000 |

## Setup

### Prerequisites

- [Vite+](https://viteplus.dev/guide/) (`vp`), which manages the Node.js version in `.node-version` and the pnpm version in `package.json`
- [Bearer](https://docs.bearer.com/guides/installation/) (optional, for local security scanning)
- For the agent sandbox: QEMU and e2fsprogs (`brew install qemu e2fsprogs` on macOS, `apt install qemu-system qemu-utils e2fsprogs` on Debian), and Docker or [Colima](https://github.com/abiosoft/colima) to build the guest image

### Getting started

1. Clone the repository

2. Install dependencies

   ```sh
   vp install
   ```

3. Push the database schema from `packages/web`

   ```sh
   vp run db:push
   ```

   The script reads `DATA_DIR` from `.env.development` unless `DATA_DIR` is already set.

4. Start the application from `packages/web`

   ```sh
   vp dev
   ```

The application can be accessed on <http://localhost:3000/>.

### Data directory

The server keeps all of its data under `DATA_DIR`. Each subdirectory has one role:

| Directory  | Contents                                                                           | Backup                         |
| ---------- | ---------------------------------------------------------------------------------- | ------------------------------ |
| `persist/` | Configuration (`config/`), databases (`db/`), and the agent's files (`sandbox/`)   | Back up                        |
| `mounts/`  | Bind-mounted user files                                                            | Backed up by their owner       |
| `cache/`   | Regenerable files. Deleting `cache/sandbox/root.qcow2` resets the agent's machine. | Do not back up, safe to delete |
| `scratch/` | Temporary files                                                                    | Do not back up, safe to delete |

The server reads its configuration from `persist/config/config.json` at startup. If the file is missing, the server writes the defaults. If the file or a data directory is invalid, the production server exits at startup. The development server reports the error on the first request. Restart the server after a change.

The application database is the SQLite file `persist/db/app.sqlite`. Define tables in `src/server/database/*.schema.ts` files. Drizzle Kit reads the tables from these files. Also add each table to the `schema` object in `src/server/database/schema.ts`, which relations and test cleanup use.

To back up the application, back up `persist/` only. In development, `DATA_DIR` is `packages/web/data`, which is ignored by Git.

The agent's transcript is the SQLite file `persist/db/agent.sqlite`. Its model credentials are in `persist/config/auth.json`, and the chosen model and provider options in `persist/config/models.json`.

The agent runs tools in a sandbox, where the data directory has a different path. Paths given to the agent are always sandbox paths. The server never passes host paths to the agent.

### Environment

`packages/web/.env.development` is committed so a new checkout runs without reconstructing its environment. It contains local-only defaults and must never hold production values or credentials for shared infrastructure.

The server also needs `SECRETS_ENCRYPTION_KEY`, a random 32-byte key in base64. It encrypts the agent's secrets in the database. Keep it out of Git and out of `DATA_DIR`. For development, put it in the ignored `packages/web/.env.development.local`:

```sh
printf 'SECRETS_ENCRYPTION_KEY=%s\n' "$(openssl rand -base64 32)" > packages/web/.env.development.local
```

The server does not start without a valid key, or with a key that cannot decrypt the stored secrets. Keep a copy of the key apart from the backups of `persist/`, for example in a password manager. A restored database needs the same key, and the stored secret values are lost without it. The key cannot be rotated yet.

### Agent

The assistant is a [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable) agent. It replies to each chat message with the `add_message` tool. Each message has a level: `attention` for information or decisions that need you now, and `normal` for information you can read later. The chat shows both levels the same way; only notifications differ. Text that the agent writes without `add_message` does not reach the chat.

Set up the models in Settings > General. Under Model providers, Add provider opens a dialog for the API key or the sign-in and the privacy options; the ⋯ button of a provider opens the same dialog to change or delete it. Test sends a short request to the primary or fallback model of that provider, or to its cheapest model, with the values in the dialog. Under Models, choose the provider, the model and the thinking level of the primary model and, optionally, of a fallback model. The chat shows a notice until the primary model is usable. A change applies from the next model request; a subagent changes at its next instruction.

When a request to the primary model fails before it returns any content, the agent sends the same request to the fallback model and keeps using the fallback for 10 minutes, then tries the primary again. Any error counts except a context overflow (the compaction handles that) and a cancelled request. An error after the answer started is not switched; the normal retries apply. Settings shows while the fallback is in use, and the server logs each switch.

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
- The agent uses only the stored credentials. It ignores provider environment variables such as `ANTHROPIC_API_KEY`.

If the agent does not answer, the server logs a warning with the reason, for example a missing credential.

#### Claude Code

Install [Claude Code](https://code.claude.com/docs/en/setup) on the server, for example with `npm install -g @anthropic-ai/claude-code`, or set `CLAUDE_PATH` to the `claude` program. Settings warns when the server cannot find it. Each model request runs `claude -p` with code adapted from [pi-claude-code](https://github.com/earendil-works/pi-claude-code) (see `packages/web/src/server/vendor/pi-claude-code/UPSTREAM.md`):

- `claude` gets the access token in `CLAUDE_CODE_OAUTH_TOKEN` and its own config folder, `cache/claude`. `claude auth login` and `~/.claude` are not used.
- `claude` gets only `PATH`, `HOME`, the temporary folder and locale variables from the server environment, so server secrets do not reach it.
- Claude Code runs no tools. The agent's tools are listed to the model, and each tool call returns to the agent.
- `claude` runs in an empty folder, `cache/claude/workspace`. The server removes the environment description that Claude Code adds (working directory, git state, platform, shell) before the request reaches Anthropic.
- A turn that Claude Code bills to usage credits instead of the plan fails with an error.

The agent can hand long work to subagents with the `subagent` tool and keep answering in the chat. A subagent starts with only its task, uses the same model, the same VM and the same tools, but cannot write to the chat or start subagents. Its report goes to the main agent, which decides what to tell the user. The main agent can list subagents, send them new instructions, resume them, and cancel their current work, which stops their running commands. Subagents are stored in `persist/db/agent.sqlite` and continue after a restart. The app sets no limit on their number, and the chat does not show them.

The agent can set timers for reminders, follow-ups and recurring work. A one-time timer has a local time; a recurring timer has a 5-field cron schedule that runs at most every 5 minutes. When a timer is due, the agent gets its note as a follow-up message, after the work it is doing. The user does not see the wake, only what the agent sends with `add_message`. Timers are stored in the `timer` table of the app database. At startup, each timer that came due while the app was not running wakes the agent once, with how late it is and how many runs were missed, and the agent decides whether to act. Settings > Triggers lists the timers and can delete them. The app keeps at most 100 timers.

The time header of each message and the timers use the time zone of the server process. Set `TZ` (for example `TZ=Australia/Melbourne`) where the server runs in UTC. A change of `TZ` applies at the next start: recurring timers keep their local time in the new zone, and one-time timers keep their instant.

### Activity

The agent records the work it did in **Monitoring > Activity**, separate from the chat. It writes one short Markdown summary per workflow with the `log_activity` tool, with one level, from low to high: verbose (shown as Detail), info, warning (partly done, or something to look at) or failure (shown as Failed). A verbose entry explains why the agent took no action on a background input, for example an email that needed nothing. The page has a **Minimum level** filter and shows Info and above by default; select **Detail and above** to see verbose entries. Search covers all levels unless you select Warning and above or Failed only.

Activity never sends a notification. When a failure needs you, the agent also sends an attention message in the chat. The agent can search the activity with `activity_search`. Subagents cannot write to or search the activity. Entries are written by the agent, so they are not a complete audit of its tool calls. Activity is stored in the `activity` table of the app database and is not deleted automatically.

### Agent sandbox

The agent has its own Debian 13 machine: a [Gondolin](https://github.com/earendil-works/gondolin) micro-VM that the server starts on the first tool call. The agent works in it with the `read`, `write`, `edit` and `bash` tools, as root. Build the guest image once from `packages/web`:

```sh
vp run sandbox:build
```

The build needs Docker. It writes the image to `cache/sandbox/images/` and marks it as current.

The agent sees these paths:

| Path in the VM | On the host                | Notes                                                                  |
| -------------- | -------------------------- | ---------------------------------------------------------------------- |
| `/`            | `cache/sandbox/root.qcow2` | Installed software. Not backed up.                                     |
| `/persist`     | `persist/sandbox/`         | Backed up.                                                             |
| `/mounts`      | `mounts/`                  | The user's files. Use real folders or bind mounts, not symbolic links. |
| `/tmp`         | VM memory                  | Lost when the VM stops.                                                |

The VM stops after `sandbox.idleStopSeconds` (60 s) without a tool call or a reply in progress. It saves its disk to `cache/sandbox/root.qcow2` when it stops and when the server shuts down (SIGTERM or SIGINT). Each save copies everything the agent installed, so a large disk makes saves slower; the server logs the duration and size of each save. Changes since the last save are lost if the server crashes. Background processes in the VM do not survive a stop.

The server sets `TMPDIR` to `scratch/sandbox/`. On Linux, Gondolin puts the VM sockets there, so `DATA_DIR` must be at most 53 bytes long. On macOS, Gondolin keeps the running VM disk and its sockets in `/tmp`.

The VM needs hardware acceleration: HVF on macOS, `/dev/kvm` on Linux. Without it, tool calls fail with the reason. Set `sandbox.allowSoftwareEmulation` in `config.json` to run it about ten times slower instead. `sandbox.memory`, `sandbox.cpus` and `sandbox.diskSize` set the VM size.

A saved disk keeps the image it was made from. A new image applies after a reset: stop the server and delete `cache/sandbox/root.qcow2`. This removes everything the agent installed outside `/persist`.

The development server does not save the VM when it stops, because its app runs in a worker thread that gets no signals. The next start stops a VM left running and cleans up its files.

### Agent browser

The VM has a headed Chromium. The agent controls it with the [agent-browser](https://github.com/vercel-labs/agent-browser) CLI in `bash`; the first command starts a KasmVNC display, openbox and Chromium in the VM. The **Browser** page shows the same window after the user selects **Show the browser**, so the user can watch it and use it, for example for a CAPTCHA or a second factor. The page says the browser is not running until the agent uses it, and it never starts the VM.

- After the last `agent-browser` command, or after the user closes the viewer, the VM stays up for `sandbox.browserIdleStopSeconds` (600 s) instead of `sandbox.idleStopSeconds`, so the user has time to take over on the same page. The VM counts this from what the browser reports, but never stays up longer than that per idle period. An open viewer also keeps the VM up, but does not delay a server shutdown.
- The profile is in `/persist/browser/profile` (`persist/sandbox/browser/` on the host), so logins and open tabs survive a restart and are backed up. Chromium has no keyring in the VM, so the cookies in the backup are not encrypted. To sign out of everything, stop the server and delete `persist/sandbox/browser/`.
- Downloads go to `/root/Downloads`. Chromium's password manager is off: the agent types credentials with secret bindings.
- Before the VM saves its disk, the server closes Chromium, so the latest cookies are written.
- The page relays the VNC WebSocket through the server at `/api/browser/viewer/websockify`, for signed-in users of the app's origin only. KasmVNC asks for a password that the VM makes each time the display starts; only the relay sends it, so other local processes and pages inside the VM cannot connect.
- The viewer's HTML and JavaScript come from the host copy that `sandbox:build` takes from the pinned KasmVNC package (`viewer-client/` in the image directory), not from the VM, so the VM cannot run code on the app's origin. The server adds a script that ignores messages from other origins and turns off WebRTC, and the frame cannot navigate the app page.
- The screen is 1280x800 and the page scales it. The clipboard works through the viewer's side panel only. The side panel also has the on-screen keyboard for phones. The viewer takes all keys while it has focus; Ctrl+Shift+1 moves focus back to the page.
- The VM cannot reach the app's host name (`ORIGIN`) or the addresses of the machine the server runs on (in Docker, the container). Gondolin also blocks private and loopback addresses, and requests whose `Host` header does not match the URL. Other sites on the same addresses as the app, for example behind the same CDN, stay reachable: the server answers only requests for its own host name (see [Docker](#docker)), so another name or a raw address does not reach the app. Other public services on the Docker host's public address are reachable, as they are from the internet.
- Images built before the browser have no viewer files: rebuild the image and reset the VM to use the browser.

### Web search and page reading

The agent has the `web_search` and `web_fetch` tools. Pick the default search provider in Settings > General: Exa (the default) or Brave. Exa works without a key through its free, rate-limited hosted service; add an Exa key to use your own account's limits. Brave needs an API key. Keys are write-only in Settings, and switching providers keeps each provider's key. A change applies to the next search, without a restart.

The settings and keys are in `persist/config/web.json` (mode `0600`), so they are backed up with `persist/`. Search and page reading run in the server, not the VM, so the keys never enter the VM.

`web_fetch` needs no search key and no VM. It returns the main content of an HTML page as Markdown, and plain text and JSON as they are. A request has a 20 s deadline, a 2 MiB download limit, and a 50 KiB output limit; truncated content says so. It does not run JavaScript or read PDFs. It refuses private, loopback and other non-public addresses, and the host name and addresses of the app (`ORIGIN`), also after DNS resolution and redirects. Other sites on the app's public IP address are refused too. `bash` in the VM keeps open network access, except for private addresses and the app (see [Agent browser](#agent-browser)). A search that a restart interrupts can run again and cost a second provider request.

### Agent secrets

The agent declares the secrets an integration needs with the `declare_secret` tool: a key for commands, a description for the user, a mode, and optionally a group, such as AnkiWeb for its username and password. Settings shows the secrets of one group together. The user enters the value in Settings, which never shows a value again. Values are encrypted with AES-256-GCM in `persist/db/app.sqlite` (see `SECRETS_ENCRYPTION_KEY` under [Environment](#environment)).

A `bash` call names the secrets it needs in its `secrets` parameter, as environment variables. Only that command gets them, and the values never appear in the tool arguments.

- **`inject`:** the command gets a placeholder. On HTTPS requests to the declared hosts, the server puts the real value into the headers and query parameters as the request leaves the VM. Requests that carry a placeholder to other hosts or over plain HTTP are blocked. Hosts are exact names, without wildcards. The value never enters the VM, but an allowed host can echo it back in a response, and the agent can still misuse the allowed API.
- **`reveal`:** the command gets the real value. Use it for request bodies, protocols other than HTTP, and login flows. Commands can copy, encode or send the value anywhere.

Values have 8 characters to 8 KiB. Inject protects only values that are hard to guess, such as API tokens: the agent can test a guess against the redaction or against the host check, so a short password can be found.

The server replaces exact secret values in tool output with `[secret KEY]` before the output reaches the transcript or the model. This prevents accidental leaks only: a changed or encoded value is not detected. New, replaced and deleted values apply to the next command without a VM restart; copies that programs already have stay. If the agent changes the mode or hosts of a secret that has a value, the current use stays until the user approves the change in Settings.

### Webhooks

The agent creates webhooks with the `webhook` tool: a name, a purpose and an address `ORIGIN/api/webhooks/<token>` with a random 32-byte token. The address works without a session, for `GET`, `POST`, `PUT`, `PATCH` and `DELETE`. Unknown and deleted addresses return 404. Anyone who knows an address can call it, so every request is untrusted input.

The server stores each request in `persist/db/app.sqlite`, runs the webhook's handler if it has one, and responds before the agent sees it. Then it gives the request to the agent as a follow-up input: after the current run if the agent is busy. The input contains the webhook name and purpose, and the method, query, headers and body in a block marked untrusted. Bodies over 8,000 characters are cut; the agent can copy the full request to its VM. A webhook adds nothing to the chat. The agent decides whether to tell the user. Stored requests that the agent did not get yet are delivered after a restart. The server does not store the `Cookie` header.

Each webhook has a body limit (default 1 MiB, at most 10 MiB) and a rate limit (default 60 requests per rolling hour, at most 3,600). Requests above them get 413 or 429, are not stored and do not wake the agent. A reverse proxy in front of the server must allow bodies of 10 MiB on `/api/webhooks/`. If an authenticating proxy (Cloudflare Access, Tailscale, oauth2-proxy and others) protects the app, bypass it on `/api/webhooks/` and do not give providers proxy credentials such as service tokens: the server stores all other headers and shows them to the agent. Delivered and dropped requests are deleted after 30 days. The request count and last request time in Settings stay.

A webhook can have a handler: JavaScript that the agent writes, with an `async function handle(request, webhook)` that returns `{ wake: false }` to drop the request or `{ wake: true, note }` to wake the agent with a short note. Handlers run in a [QuickJS](https://github.com/vercel-labs/quickjs-wasi) WebAssembly sandbox in the server, with `crypto.subtle`, `TextEncoder`, `TextDecoder`, `URL`, `URLSearchParams` and `Headers`, no network, timers or files, 1 second and 64 MiB. A failed handler wakes the agent with the error.

A handler can also return `response: { status, headers, body }` to answer the sender, for example to echo a verification challenge such as the Microsoft Graph `validationToken`. Without one, or when the handler fails, the sender gets `200 ok`. The server owns cookies, redirects and security headers: a handler cannot set `Set-Cookie`, `Location`, `Refresh`, `Clear-Site-Data`, `Content-Security-Policy`, `X-Content-Type-Options` or framing headers. Every webhook response gets `Content-Security-Policy: sandbox; default-src 'none'` and `X-Content-Type-Options: nosniff`, so content from a handler cannot run script on the app origin.

Handlers check signatures with the webhook's signing secret. The agent lets the server generate one, or records one that a provider's API returned; the agent can read these secrets. For providers that the user sets up in their website, the user enters the secret in Settings, which never shows it again. The agent's handler still gets this secret, so the agent can read it through a handler. Signing secrets are encrypted like agent secrets, but they are not redacted: a leaked signing secret only lets someone forge requests, which the agent already treats as untrusted.

### Notifications

The app sends a Web Push notification for each new agent message while the chat is not open on any device. The chat counts as open while a signed-in browser shows the chat page; a hidden tab, another page of the app or a closed app does not count. Turn notifications on per device in Settings > General. Each device chooses whether its notifications show the message text or only "New message", and Settings can send a test notification. Attention messages send a high-priority notification. Normal messages send a normal-priority notification that asks the browser to stay silent; some browsers and systems still play a sound or vibrate. A tap on a notification opens the chat at that message.

A device belongs to its sign-in: signing out, or 30 days without opening the app, turns its notifications off. On iPhone and iPad, notifications work only in the Home Screen app (iOS 16.4 or later): open the app in Safari, use Share, then Add to Home Screen, open it from there and sign in again. Desktop browsers and Android work from a normal tab. Web Push needs the HTTPS origin in `ORIGIN`; `localhost` works for development.

The server makes its VAPID key pair at the first start and keeps it in `persist/config/push.json`. Back it up with the rest of `persist/`: with a new key pair, every device must turn notifications on again. Payloads are encrypted for the device, so the push service of the browser vendor does not see the message text.

### Authentication

You sign in with a passkey. Every page and procedure except sign-in needs a session. To add a passkey, run this from `packages/web` on the server:

```sh
vp run passkey:add
```

It prints a setup link that works once, for 15 minutes. Open it on the device that should hold the passkey. Run it again for each further passkey; register at least two, so losing one device does not lock you out.

Passkeys belong to the domain in `ORIGIN`. Always open the app through that domain: passkeys do not work on a LAN IP address, and changing the domain means adding new passkeys.

A sign-in lasts 30 days and is renewed while you use the app. `vp run passkey:revoke` signs out every browser and cancels every setup link that was not used yet. After losing a device, run `vp run passkey:revoke --passkeys` instead: the lost device still holds a passkey otherwise. Then add new passkeys on your other devices with `passkey:add`. Shell access to the server is the recovery path.

### Docker

The `Dockerfile` at the repository root builds the app image for amd64 and arm64. The build needs BuildKit (Docker Buildx). Build it on a host with the target architecture, again for each update:

```sh
docker build -t ai-assistant .
```

The image does not contain the domain. Set it at runtime with the `ORIGIN` environment variable, for example `https://assistant.example.com`. The server does not start without it.

The image runs the production server on port 3000 as the `node` user (UID 1000), with `DATA_DIR=/data`. It also holds the workspace and its dependencies, so the scripts of `packages/web` run with `pnpm run` in the container.

The image does not contain Claude Code. Build your own image from it that installs Claude Code, and set `CLAUDE_PATH` if `claude` is not on `PATH`:

```dockerfile
FROM ai-assistant
USER root
RUN npm install -g @anthropic-ai/claude-code@<version> && npm cache clean --force
ENV DISABLE_AUTOUPDATER=1
USER node
```

The host needs `/dev/kvm` (see [Agent sandbox](#agent-sandbox)). For a first deployment, with the data in `/srv/ai-assistant` owned by UID 1000:

1. Push the schema. Run this again after each update. If drizzle-kit warns about data loss, check the schema change before you confirm.

   ```sh
   docker run --rm -it -v /srv/ai-assistant:/data ai-assistant pnpm run db:push
   ```

2. Build the guest image into `/data` with the `sandbox-builder` target. This is the only step that needs the Docker socket. Run it again only to update the guest; a new guest image applies after a reset.

   ```sh
   docker build --target sandbox-builder -t ai-assistant-sandbox-builder .
   docker run --rm -v /var/run/docker.sock:/var/run/docker.sock \
     --group-add "$(stat -c %g /var/run/docker.sock)" \
     -v /srv/ai-assistant:/data ai-assistant-sandbox-builder
   ```

3. Start the server. It needs no privileged mode and no capabilities. The stop timeout gives it time to save the VM disk.

   ```sh
   docker run -d --name ai-assistant --restart unless-stopped \
     --device /dev/kvm --cap-drop ALL --security-opt no-new-privileges \
     --stop-timeout 90 -p 127.0.0.1:3000:3000 \
     -e ORIGIN=https://assistant.example.com \
     -e SECRETS_ENCRYPTION_KEY=... -e TZ=Australia/Melbourne \
     -v /srv/ai-assistant:/data ai-assistant
   ```

4. Add a passkey (see [Authentication](#authentication)), then set up the model in Settings > General (see [Agent](#agent)):

   ```sh
   docker exec -it ai-assistant pnpm run passkey:add
   ```

A reverse proxy in front of the app must serve HTTPS on `ORIGIN`, keep the `Host` header of the request, pass WebSocket upgrades on `/api/browser/viewer/websockify`, and not buffer server-sent events (see [Chat page](#chat-page)).

The server answers pages, API calls and the browser viewer only for the host name of `ORIGIN`, on any port. Other requests get `421 Misdirected Request`, also requests for `localhost`: a health check must send the app's host name in the `Host` header. Built files such as scripts and icons are served for any host name.

## Development

### API

Clients call procedures through oRPC at `/api/rpc`. The server rejects a procedure call without the header `x-csrf-token: orpc` as a CSRF protection. The oRPC client in `src/lib/orpc.ts` sends it. Other callers, such as `curl`, must send it too.

Procedures other than sign-in need the `session` cookie of a signed-in browser.

`chat.send` needs a `clientKey` (a UUID made by the client). A resend with the same key stores the message once:

```sh
curl -X POST http://localhost:3000/api/rpc/chat/send \
  -H 'content-type: application/json' -H 'x-csrf-token: orpc' \
  -H "cookie: session=$SESSION" \
  -d "{\"json\":{\"text\":\"Hello\",\"clientKey\":\"$(uuidgen | tr A-Z a-z)\"}}"
```

### Chat page

The chat is the page at `/`. It receives new messages and the agent status through `chat.stream`, a server-sent event stream. The server sends a keep-alive comment every 5 s and the agent status every 15 s. The page reconnects from the last message it has, so no message is lost: at once when the tab becomes visible or the browser goes online, after 45 s without an event, and 2 s after any other drop. A reverse proxy in front of the app must not buffer `text/event-stream` responses (nginx: `proxy_buffering off` or the `X-Accel-Buffering: no` header) and must allow an idle time above 5 s. Cloudflare named tunnels, Caddy and Tailscale work as they are.

### Internationalization

Every UI facing string must be internationalized using Lingui. Default locale message catalog is not committed. Application code must not use the global Lingui instance. Use `useLingui()` in components, and `getI18n()` or an injected instance elsewhere; this is enforced by lint.

### Code quality and testing

Formatting, linting, and type checking are enforced in CI. They run together with:

```sh
vp check
```

Formatting and lint issues can be fixed with:

```sh
vp check --fix
```

Formatter and linter settings are in the `fmt` and `lint` blocks of the root `vite.config.ts`.

Security scanning can be run locally with:

```sh
bearer scan .
```

Run tests with:

```sh
vp test
vp run -r test-e2e
```

End-to-end tests run against a server started by Playwright through `packages/web/e2e/server.ts`. It creates a temporary `DATA_DIR`, pushes the schema into it, and serves the app on port 3000. In CI, it serves a production build. Locally, it runs the development server. If a server already listens on port 3000 locally, Playwright reuses it instead. To iterate quickly, keep `vp dev` running in `packages/web`, and run single specs or `vp exec playwright test --ui` there. The reused server uses your own data directory, so tests must not depend on existing data.

Unit tests never start a VM. The sandbox tests against a real VM run only when asked, with a data directory that has a built image:

```sh
SANDBOX_IT=1 SANDBOX_IT_DATA_DIR=./data vp test src/server/sandbox/sandbox.integration.test.ts
```

### Git

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) with no scopes.

#### Branch conventions

| Branch               | Use                                                         | Description                                                                                                                                                                     |
| -------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev`                | Trunk branch                                                | Pull requests targeting `dev` use squash merges and their titles become the resulting commit messages. Pull request titles must also follow the Conventional Commits convention |
| `(feat\|fix\|...)/*` | Topic branches                                              | Prefixed by Conventional Commit types                                                                                                                                           |
| `private/*`          | Personal/experimental branches (e.g. backups, scratch work) | Free-form use                                                                                                                                                                   |
