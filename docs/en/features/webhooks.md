---
title: Webhooks
description: Public webhook addresses that wake the assistant, the webhook tool, the handler API, limits and signing secrets. Read before creating or changing a webhook or its handler.
order: 17
---

# Webhooks

A webhook is a public address that an outside service calls to wake the assistant, for example on a push to GitHub or an alert from a home automation system. A webhook can have a handler: a short JavaScript function that checks and filters requests before they wake the assistant.

## How to use it

Ask the assistant to react to events from a service, for example "Tell me when a build fails on GitHub." The assistant creates the webhook and, where the service has an API for it, registers the address there. Otherwise it gives you the address to enter in the service's website.

When you set up the webhook in the service's website and the service gives you a signing secret, enter it in Settings > Triggers under the webhook. Settings never shows it again. Then tell the assistant that it is done.

Open a webhook under Settings > Triggers for its address, purpose, request count and last request. For more than 10 webhooks, search by name or purpose, or select Missing secret to find webhooks that need a signing secret. You can copy an address, enter or delete a signing secret, and delete a webhook. A deleted address stops working at once.

## How it works

### The webhook tool

The assistant manages webhooks with the `webhook` tool:

- `create`: a name (short, lowercase, with dashes, such as `github-push`), a purpose, and optionally a handler, `maxBodyBytes`, `maxRequestsPerHour`, `secret` or `secretValue`.
- `update`: the name and the fields to change. An empty handler removes the handler.
- `list`: all webhooks with their address, limits, handler state and signing secret state.
- `delete`: the name. The address stops working, and the stored requests are deleted.
- `requests`: the recent requests of a webhook.
- `copy`: writes a full stored request to `/root/webhooks/<requestId>/` on the machine (`request.json` and `body`).
- `test`: runs the handler on a stored request without waking the assistant.

The address is `ORIGIN/api/webhooks/<token>` with a random {{webhooks.tokenBytes}}-byte token. It works without a session, for `GET`, `HEAD`, `POST`, `PUT`, `PATCH` and `DELETE`. Unknown and deleted addresses return 404. The app keeps at most {{webhooks.max}} webhooks.

### Requests

The server stores each request in `persist/db/app.sqlite`, runs the handler if there is one, and responds before the assistant sees the request. The server does not store the `Cookie` header. Then it gives the request to the assistant as a follow-up input, after the current run if the assistant is busy.

The input starts with its local time, then a `[webhook NAME]` line, the purpose and the request ID. The handler note, the method, the query, the headers and the body follow in a block marked untrusted. Bodies over {{webhooks.inputBodyMax}} characters are cut, and binary bodies are summarized. The assistant uses `copy` to read the full request.

A webhook adds nothing to the chat. The assistant decides whether to tell you. Stored requests that the assistant did not get yet are delivered after a restart. Agents cannot manage webhooks.

### Limits

Each webhook has a body limit (default {{webhooks.bodyDefault}}, from {{webhooks.bodyMin}} to {{webhooks.bodyMax}}) and a rate limit (default {{webhooks.rateDefault}} accepted requests per rolling hour, at most {{webhooks.rateMax}}). Requests above them get 413 or 429, are not stored and do not wake the assistant. Delivered and dropped requests are deleted after {{webhooks.retention}}. The request count and last request time in Settings stay.

If an authenticating proxy (Cloudflare Access, Tailscale, oauth2-proxy and others) protects the app, bypass it on `/api/webhooks/`. Do not give services proxy credentials such as service tokens: the server stores all other headers and shows them to the assistant.

### Handlers

A handler defines `async function handle(request, webhook)`. It runs in a [QuickJS](https://github.com/vercel-labs/quickjs-wasi) WebAssembly sandbox in the server, before the assistant wakes.

`request` has:

- `id`: the request ID,
- `method`: the HTTP method,
- `query`: a `URLSearchParams`,
- `headers`: a `Headers`,
- `body`: a `Uint8Array`,
- `text()` and `json()`: the body as text or parsed JSON.

`webhook` has `name` and `secret` (the signing secret, if it is set).

The handler returns one of:

- `{ wake: false }`: drop the request. The assistant does not wake.
- `{ wake: true, note }`: wake the assistant. The optional `note` is a short text of at most {{webhooks.noteMaxLength}} characters, shown with the request.

Both can also have `response: { status, headers, body }` to answer the sender: `status` from 200 to 599 (default 200), `headers` as an object of strings and `body` as a string of at most {{webhooks.responseBodyMax}}. Use it for verification challenges. For example, Microsoft Graph sends `?validationToken=…` and expects it back as `text/plain`. Slack, Meta, Dropbox, Twitch and Zoom have similar checks. A challenge returns `wake: false`. Without `response`, or when the handler fails, the sender gets `200 ok`.

The server owns cookies, redirects, security and framing headers. A handler cannot set {{webhooks.reservedHeaders}}. Every webhook response gets {{webhooks.forcedHeaders}}, so content from a handler cannot run script on the app's origin.

The handler has `crypto.subtle`, `TextEncoder`, `TextDecoder`, `URL`, `URLSearchParams` and `Headers`. It has no network, no timers and no files. A run has {{webhooks.handlerTimeLimit}} and {{webhooks.handlerMemoryLimit}}. The server checks a handler when the assistant saves it. A handler that fails at run time wakes the assistant with the error, and the assistant fixes it with `update`.

This handler checks a GitHub signature:

```js
async function handle(request, webhook) {
  if (webhook.secret === undefined) {
    return { wake: false, note: "No signing secret is set." };
  }
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(webhook.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, request.body);
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  if (request.headers.get("x-hub-signature-256") !== `sha256=${hex}`) {
    return { wake: false };
  }
  const event = request.headers.get("x-github-event");
  return { wake: true, note: `GitHub ${event} event` };
}
```

### Signing secrets

A signing secret belongs to its webhook and has at least {{webhooks.secretMinLength}} characters. It has one of three sources:

- `generate`: the server makes a secret and returns it to the assistant, which gives it to the service through the service's API.
- `secretValue`: the assistant records a secret that the service's API returned.
- `user`: you enter the secret in Settings, for services that you set up in their website.

The assistant can read generated and recorded secrets with `list`. A secret that you entered is not in `list`, but the handler gets it, so the assistant can get it through its handler. Settings only hides it from view.

## Security

### What it protects against

- Guessed addresses. The token is long and random.
- Floods and large bodies. Requests above the limits are not stored and do not wake the assistant.
- Handler code that reaches the server. The handler has no network, files or host functions, and it has time and memory limits.
- Script on the app's origin from a handler response. Responses are sandboxed, and handlers cannot set cookies, redirects or security headers.
- Instructions in requests. The request is in a block marked untrusted, and the assistant uses it only as information for the purpose of the webhook. This is a rule for the model.
- Lost requests after a restart. Requests are stored before the assistant gets them.

### What it does not protect against

- Calls from anyone who knows the address. Without a signature check in the handler, every request can be forged. Treat every request as untrusted.
- Forged requests after a signing secret leaks. Signing secrets are encrypted like other secrets, but they are not redacted. A leaked signing secret only lets someone forge requests, which the assistant already treats as untrusted.
- Delays in the server. A handler run blocks other work in the server for up to {{webhooks.handlerTimeLimit}}.
- Proxy credentials in stored headers, if a proxy in front of the app adds them.
- Signature schemes that need network access, such as a check against a key set on another server.
- A prompt-injected assistant that acts on a forged request within its other rules.
