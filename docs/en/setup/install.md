---
title: Install with Docker
description: How to build the image, deploy the app with Docker and put a reverse proxy in front of it.
order: 1
---

# Install with Docker

The `Dockerfile` at the repository root builds the app image for amd64 and arm64. The build needs BuildKit (Docker Buildx). Build it on a host with the target architecture, again for each update:

```sh
docker build -t ai-assistant .
```

The image does not contain the domain. Set it at runtime with the `ORIGIN` environment variable, for example `https://assistant.example.com`. The server does not start without it.

The image runs the production server on port 3000 as the `node` user (UID 1000), with `DATA_DIR=/data`. It also holds the workspace and its dependencies, so the scripts of `packages/web` run with `pnpm run` in the container.

The image does not contain Claude Code. To use a Claude plan (see [Claude Code](models.md#claude-code)), build an image from it that installs Claude Code, and set `CLAUDE_PATH` if `claude` is not on `PATH`:

```dockerfile
FROM ai-assistant
USER root
RUN npm install -g @anthropic-ai/claude-code@<version> && npm cache clean --force
ENV DISABLE_AUTOUPDATER=1
USER node
```

The host needs `/dev/kvm` (see [The assistant's machine](../features/machine.md)).

## First deployment

These steps keep the data in `/srv/ai-assistant`, owned by UID 1000.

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

4. Add a passkey (see [Sign-in with passkeys](authentication.md)), then set up the model in Settings > General (see [Model providers](models.md)):

   ```sh
   docker exec -it ai-assistant pnpm run passkey:add
   ```

## Reverse proxy

A reverse proxy in front of the app must:

- serve HTTPS on `ORIGIN` and keep the `Host` header of the request,
- pass WebSocket upgrades on `/api/browser/viewer/websockify`,
- not buffer `text/event-stream` responses (nginx: `proxy_buffering off` or the `X-Accel-Buffering: no` header), and allow an idle time above 5 seconds, because the chat receives its messages as server-sent events. Cloudflare named tunnels, Caddy and Tailscale work as they are,
- allow bodies of {{webhooks.bodyMax}} on `/api/webhooks/` (see [Webhooks](../features/webhooks.md)).

The server answers pages, API calls and the browser viewer only for the host name of `ORIGIN`, on any port. Other requests get `421 Misdirected Request`, also requests for `localhost`: a health check must send the app's host name in the `Host` header. Built files such as scripts and icons are served for any host name.
