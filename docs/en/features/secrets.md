---
title: Secrets
description: How the assistant declares secrets, how the user enters them, how commands get them, host patterns, and what inject and reveal protect. Read before declaring or using a secret.
order: 14
---

# Secrets

Secrets hold API keys, tokens and passwords for the assistant's integrations. The assistant declares the secrets it needs. You enter the values in Settings. The assistant never sees an inject value, and it never gets a value in the chat.

## How to use it

Ask the assistant to set up an integration, for example "Connect to my Notion workspace." The assistant tells you which secrets to enter. Open Settings > Secrets & accounts. Under Agent secrets, check the mode and the hosts in Sent only to, then enter each value and save it. Saving a value for a secret that has no value, the first value or a new value after a deletion, approves the mode and hosts that the assistant declared. Then tell the assistant that it is done. Settings never shows a saved value again.

Never send a secret in the chat. Settings shows a warning when you save a reveal value.

When the assistant changes the mode or the hosts of a secret that has a value, Settings shows the change. Approve it to make it active. Until then, the current use stays.

## How it works

### Declaring

The assistant declares a secret with `declare_secret`:

- `key`: a stable key for commands, such as `notion` or `anki-password`. Letters, digits, dots, dashes and underscores.
- `description`: a short text for you, such as "AnkiWeb password". Settings shows it as the title.
- `group`: the integration, such as "AnkiWeb". Settings shows the secrets of one group together.
- `mode`: `inject` or `reveal`.
- `hosts`: for `inject`, the HTTPS host names where the value may go, at most {{secrets.hostsMax}}.

`list_secrets` shows the declared secrets with their mode, hosts, whether a value is set and pending changes. No tool returns a value. The app keeps at most {{secrets.max}} secrets. A value has {{secrets.valueMinLength}} characters to {{secrets.valueMaxSize}}.

A new secret, any change of a secret without a value, and a change of the description or the group apply at once. A change of the mode or the hosts of a secret that has a value waits for your approval. To withdraw a pending change, the assistant declares the secret again as it is now.

### Using

A `bash` call names the secrets it needs in its `secrets` parameter. It maps environment variable names to secret keys, for example `{"NOTION_API_TOKEN": "notion"}`. Only that command gets them, and the values never appear in the tool arguments. The assistant gives a CLI its token through an environment variable instead of its login command. New, replaced and deleted values apply to the next command without a VM restart. Copies that programs already have stay.

- `inject`: the command gets a placeholder. On HTTPS requests to the declared hosts, the server puts the real value into the headers, including Basic authentication, and the query parameters as the request leaves the VM. It does not change request bodies. Requests that carry a placeholder to other hosts or over plain HTTP are blocked, also after a redirect. The assistant prefers `inject`.
- `reveal`: the command gets the real value. The assistant uses it only for request bodies and login flows, for example to type a password in the [browser](browser.md).

### Host patterns

A host is an exact host name, such as `api.notion.com`. A pattern with a leading `*.`, such as `*.example.com`, matches subdomains at any depth, such as `a.example.com` and `a.b.example.com`, but not `example.com` itself. Add both when both are needed. Patterns for a whole public suffix, such as `*.com` or `*.co.uk`, IP addresses, ports and partial labels are not allowed.

### Redaction

The server replaces exact secret values in tool output with `[secret KEY]` before the output reaches the transcript or the model. This prevents accidental leaks only. A changed or encoded value is not detected, so the assistant does not print, encode or store values.

If a value may have leaked, the assistant tells you which secret and how. It never repeats the value and does not revoke or rotate the secret itself. Treat the secret as leaked and replace it at the provider.

### Storage

Values are encrypted with AES-256-GCM in `persist/db/app.sqlite` (see [Encryption key](../setup/configuration.md#encryption-key)).

## Security

### What it protects against

- Inject values in the VM. The VM sees only a placeholder.
- An inject value sent to a host that is not approved, over plain HTTP or through a redirect.
- Accidental leaks of exact values into the transcript and to the model provider.
- A copied database or backup without the encryption key.
- Changes of mode or hosts without your approval. Once a secret has a value, Settings approves exactly the change that you saw.

### What it does not protect against

- Deliberate copies of a reveal value. Programs in the VM can read, copy, encode and send it anywhere.
- Misuse of an approved API. Hosts limit where a value goes, not what the assistant does with the API.
- Hosts that you did not check before you saved a value for a secret that had none.
- Subdomains that other people control. A `*.` pattern also covers them.
- An approved host that echoes the value back in a response.
- Guessing. Inject protects only values that are hard to guess, such as API tokens. Use inject with long random values, not with short passwords.
- Changed or encoded values, screenshots, images and binary output. Redaction finds exact text only.
- Values that the assistant copied to `/workspace` or the VM disk, and requests already sent. Deleting a secret does not revoke it at the provider.
- Old values after a restart. Replaced values are redacted only until the server restarts.
- A compromised server. Encryption protects the values at rest only. Without the key, the values are lost.
- Secrets in notes and skills. The app stores them as written. Only tool output that the model gets is redacted.
