---
title: Secrets
description: How the assistant declares secrets, how the user enters them, how commands get them, host patterns, and what inject and reveal protect. Read before declaring or using a secret.
order: 15
---

# Secrets

Secrets hold API keys, tokens and passwords for integrations. Ask the assistant to set up access, then open Settings > Account and Secrets. Never send a value in chat.

## What needs approval

- **Review requests** for secrets and [OAuth services](oauth.md) in one list. Check the key, change and consequences. Closing the dialog keeps the request pending. Select Reject to discard the request or Keep it to reject a deletion. If the request changes or the assistant withdraws it, an open review cannot approve it.
- **First value.** For lists over 10 entries, use the Missing filter to find secrets that need a value. Before selecting Approve and save, check the key, the mode and the hosts allowed for inject. This also applies after clearing a value. A proposed first value counts as a request, not a missing value.
- **Save your own value** to discard a proposed first value or replacement. Other pending changes, including deletion, still apply to the new value if you approve them.
- **Clearing a value** takes effect immediately, cancels all pending changes for that secret and keeps its declaration. Settings never shows stored values.

Tell the assistant when you are done. The app does not send a push notification or create an Activity entry for a request.

## How it works

### Declaring

The assistant declares a secret with `declare_secret`:

- `key`: a unique key for commands, such as `notion` or `anki-password`. Letters, digits, dots, dashes and underscores.
- `description`: a short text for you, such as "AnkiWeb password". Settings shows it as the title.
- `group`: the integration, such as "AnkiWeb".
- `mode`: `inject` or `reveal`.
- `hosts`: for `inject`, the HTTPS host names where the value may go, at most {{secrets.hostsMax}}.

`list_secrets` shows the declared secrets with their mode, hosts, whether a value is set and pending changes. No tool returns a value. The app keeps at most {{secrets.max}} secrets. A value has {{secrets.valueMinLength}} characters to {{secrets.valueMaxSize}}.

### Managing

- `declare_secret` updates a declaration. To rename a key, pass the current `key` and a different `newKey`. To change its display name, edit `description`.
- `delete_secret` removes the declaration and its value, freeing a slot. It does not revoke credentials at the provider.
- A declaration without a value can change or be deleted immediately. With a value, changing mode, adding destinations, renaming the key or deleting the declaration requires approval. A mixed edit waits as a whole. Changing the description or group or narrowing the hosts alone applies immediately. For example, `*.example.com` includes `api.example.com` but not `example.com`.
- The old key is retired permanently when a rename or deletion takes effect. Commands using it fail. The assistant updates references in skills, notes and scheduled work and reports any it cannot fix.
- `withdraw_secret_change` cancels a pending request. Withdraw a pending value or deletion before editing a declaration. A new declaration edit supersedes any pending declaration edit, even if it only changes the name. Re-declaring the active settings cancels a declaration edit.

### Proposing a value

`set_secret_value` takes a declared `key`. Omit `command` to generate a random value, or provide a command that writes just the new token to standard output on the assistant's machine. Never put a value in the command itself. The tool does not return the output to the model. Both first values and replacements proposed by the assistant require approval. Until approval, commands use the previous value or fail if none is set.

Approval controls use by the app, not the command that obtained the token. A command can leave copies on the machine or change state at the provider even if you reject the proposal. Use Settings for credentials you already have.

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

- Exposing inject values to commands through secret bindings. The VM gets a placeholder.
- An inject value sent to a host that is not approved, over plain HTTP or through a redirect.
- Accidental leaks of exact values into the transcript and to the model provider.
- A copied database or backup without the encryption key.
- Changes of mode or widening the allowed hosts without your approval. Once a secret has a value, Settings approves exactly the change that you saw.

### What it does not protect against

- Deliberate copies of a reveal value. Programs in the VM can read, copy, encode and send it anywhere.
- Misuse of an approved API. Hosts limit where a value goes, not what the assistant does with the API.
- Hosts that you did not check before you saved a value for a secret that had none.
- Subdomains that other people control. A `*.` pattern also covers them.
- An approved host that echoes the value back in a response.
- Guessing. Inject protects only values that are hard to guess, such as API tokens. Use inject with long random values, not with short passwords.
- Changed or encoded values, screenshots, images and binary output. Redaction finds exact text only.
- Values that the assistant copied to `/workspace` or the VM disk, and requests already sent. Deleting a secret does not revoke it at the provider.
- Old values after a restart. Replaced values and discarded proposals are redacted only until the server restarts.
- A compromised server. Encryption protects the values at rest only. Without the key, the values are lost.
- Secrets in notes and skills. The app stores them as written. Only tool output that the model gets is redacted.
