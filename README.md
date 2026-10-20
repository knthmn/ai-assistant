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

The agent's transcript is the SQLite file `persist/db/agent.sqlite`, and its model credential is `persist/config/auth.json`.

The agent runs tools in a sandbox, where the data directory has a different path. Paths given to the agent are always sandbox paths. The server never passes host paths to the agent.

### Environment

`packages/web/.env.development` is committed so a new checkout runs without reconstructing its environment. It contains local-only defaults and must never hold production values or credentials for shared infrastructure.

### Agent

The assistant is a [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable) agent on `claude-sonnet-5-5`, through a Claude Pro/Max subscription and the Claude Code CLI. It replies to each chat message with the `add_message` tool.

Install [Claude Code](https://code.claude.com/docs/en/setup) on the server, for example with `npm install -g @anthropic-ai/claude-code`, or set `CLAUDE_PATH` to the `claude` program. Then log in once from `packages/web`:

```sh
vp run auth:login
```

The script reads `DATA_DIR` from `.env.development` unless `DATA_DIR` is already set. Choose the copy code login on a machine without a browser.

The agent uses only the stored credential. It ignores `ANTHROPIC_API_KEY` and the other Anthropic environment variables, so it never falls back to the paid API. If the agent does not answer, the server logs a warning with the reason, for example a missing login or a missing `claude`.

Each model request runs `claude -p` with code adapted from [pi-claude-code](https://github.com/earendil-works/pi-claude-code) (see `packages/web/src/server/vendor/pi-claude-code/UPSTREAM.md`):

- `claude` gets the access token in `CLAUDE_CODE_OAUTH_TOKEN` and its own config folder, `cache/claude`. `claude auth login` and `~/.claude` are not used.
- `claude` gets only `PATH`, `HOME`, the temporary folder and locale variables from the server environment, so server secrets do not reach it.
- Claude Code runs no tools. The agent's tools are listed to the model, and each tool call returns to the agent.
- `claude` runs in an empty folder, `cache/claude/workspace`. The server removes the environment description that Claude Code adds (working directory, git state, platform, shell) before the request reaches Anthropic.
- A turn that Claude Code bills to usage credits instead of the plan fails with an error.

The time header of each message uses the time zone of the server process. Set `TZ` (for example `TZ=Australia/Melbourne`) where the server runs in UTC.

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

### Authentication

You sign in with a passkey. Every page and procedure except sign-in needs a session. To add a passkey, run this from `packages/web` on the server:

```sh
vp run passkey:add
```

It prints a setup link that works once, for 15 minutes. Open it on the device that should hold the passkey. Run it again for each further passkey; register at least two, so losing one device does not lock you out.

Passkeys belong to the domain in `VITE_ORIGIN`. Always open the app through that domain: passkeys do not work on a LAN IP address, and changing the domain means adding new passkeys.

A sign-in lasts 30 days and is renewed while you use the app. `vp run passkey:revoke` signs out every browser and cancels every setup link that was not used yet. After losing a device, run `vp run passkey:revoke --passkeys` instead: the lost device still holds a passkey otherwise. Then add new passkeys on your other devices with `passkey:add`. Shell access to the server is the recovery path.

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
