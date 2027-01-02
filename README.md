# AI Assistant

A self-hosted personal AI assistant.

## Packages

| Package                                 | Description                 |
| --------------------------------------- | --------------------------- |
| [@ai-assistant/web](packages/web)       | Web application — port 3000 |
| [@ai-assistant/mobile](packages/mobile) | Android app (Capacitor)     |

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

### Data directory and environment

The user documentation is in [`docs/en`](docs/en/index.md). It describes the data directory, the configuration and every feature, and the assistant reads it on its machine at `/app/docs`. This README covers development only.

In development, `DATA_DIR` is `packages/web/data`, which is ignored by Git. If the configuration or a data directory is invalid, the development server reports the error on the first request.

`packages/web/.env.development` is committed so a new checkout runs without reconstructing its environment. It contains local-only defaults and must never hold production values or credentials for shared infrastructure.

The server also needs `SECRETS_ENCRYPTION_KEY` (see [Configuration and data](docs/en/setup/configuration.md#encryption-key)). For development, put it in the ignored `packages/web/.env.development.local`:

```sh
printf 'SECRETS_ENCRYPTION_KEY=%s\n' "$(openssl rand -base64 32)" > packages/web/.env.development.local
```

To use the assistant's machine, build the guest image once from `packages/web`. The build needs Docker and writes the image to `local/sandbox/images/`:

```sh
vp run sandbox:build
```

The development server does not save the VM when it stops, because its app runs in a worker thread that gets no signals. The next start stops a VM left running and cleans up its files.

## Development

### Database

The app database is the SQLite file `persist/db/app.sqlite`. Define tables in `src/server/database/*.schema.ts` files. Drizzle Kit reads the tables from these files. Also add each table to the `schema` object in `src/server/database/schema.ts`, which relations and test cleanup use.

### Documentation

Write the user documentation in `docs/en`, one Markdown file per page, in the third person ("the assistant"). Each page starts with YAML frontmatter with `title`, `description` (what the page covers and when to read it) and an optional `order`. Folders are groups.

Write values that come from the code as placeholders, for example `{{webhooks.bodyMax}}`. The values are in `packages/web/src/server/docs/docValues.ts`. At startup, the server renders the pages into `local/docs` and mounts that folder read-only in the assistant's machine at `/app/docs`. The `title` and `description` of each page form the docs map in the assistant's prompt. After you change them, update the prompt snapshot with `vp test -u src/server/agent/systemPrompt.test.ts` from `packages/web` and check the diff. A page cannot contain a literal `{{`. A unit test fails on an unknown, unused or malformed placeholder, on a broken relative link and on a page that `index.md` does not link.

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

The chat is the page at `/`. It receives new messages and the agent status through `chat.stream`, a server-sent event stream. The server sends a keep-alive comment every 5 s and the agent status every 15 s. The page reconnects from the last message it has, so no message is lost: at once when the tab becomes visible or the browser goes online, after 45 s without an event, and 2 s after any other drop. See [Install with Docker](docs/en/setup/install.md#reverse-proxy) for the reverse proxy settings that the stream needs.

### Saved UI

`src/serviceWorker/sw.js` saves the UI so that the app starts without the server. The build writes a build ID and the list of files under `/assets/` into it. The root route compares the build ID from `auth.status` with its own; if they differ, the page saves the new UI and reloads once. A server that does not answer is a state of its own (`ServerUnreachableError`), never signed out. The development server saves nothing, so test this with a production build.

### Android app

`packages/mobile` is a Capacitor 8 app that loads the server at `ORIGIN` (`server.url`); nothing of the web app is bundled except `www/unreachable.html`, the page for a failed start without a saved UI. See [Android app](docs/en/setup/android-app.md) for the server side.

Prerequisites: JDK 21 (`brew install --cask temurin@21`), the Android SDK with `platform-tools`, `platforms;android-36` and `build-tools;36.0.0` (`brew install --cask android-commandlinetools`, then `sdkmanager`), and `JAVA_HOME` and `ANDROID_HOME` set. Any IDE with Android support can open `packages/mobile/android`; set `CAPACITOR_ANDROID_STUDIO_PATH` for `cap open android`.

Files that are not in Git:

- `packages/mobile/android/app/google-services.json` from the Firebase project (`firebase apps:sdkconfig ANDROID <app-id>`).
- `packages/mobile/android/keystore.properties` with `storeFile`, `storePassword`, `keyAlias` and `keyPassword` of the release keystore. Keep the keystore and its passwords in a password manager: a new key means a new fingerprint in `nativeApps` and a reinstall.

Build and install from `packages/mobile`:

```sh
ORIGIN=https://assistant.example.com vp run build:android
vp run install:android
```

The app ID is `app.knthmn.assistant`. The Firebase app and `nativeApps` must use the same ID.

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
