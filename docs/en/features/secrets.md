---
title: Secrets
description: How the assistant declares secrets, how the user enters them, and what inject and reveal protect. Read before declaring or using a secret.
order: 9
---

# Secrets

The assistant declares the secrets an integration needs with the `declare_secret` tool: a key for commands, a description for the user, a mode, and optionally a group, such as AnkiWeb for its username and password. Settings shows the secrets of one group together. The user enters the value in Settings, which never shows a value again. Values are encrypted with AES-256-GCM in `persist/db/app.sqlite` (see [Encryption key](../setup/configuration.md#encryption-key)).

A `bash` call names the secrets it needs in its `secrets` parameter, as environment variables. Only that command gets them, and the values never appear in the tool arguments.

- `inject`: the command gets a placeholder. On HTTPS requests to the declared hosts, the server puts the real value into the headers and query parameters as the request leaves the VM. Requests that carry a placeholder to other hosts or over plain HTTP are blocked. The value never enters the VM, but an allowed host can echo it back in a response, and the assistant can still misuse the allowed API.
- `reveal`: the command gets the real value. Use it for request bodies, protocols other than HTTP, and login flows. Commands can copy, encode or send the value anywhere.

Values have {{secrets.valueMinLength}} characters to {{secrets.valueMaxSize}}. Inject protects only values that are hard to guess, such as API tokens: the assistant can test a guess against the redaction or against the host check, so a short password can be found.

The server replaces exact secret values in tool output with `[secret KEY]` before the output reaches the transcript or the model. This prevents accidental leaks only: a changed or encoded value is not detected. New, replaced and deleted values apply to the next command without a VM restart; copies that programs already have stay. If the assistant changes the mode or hosts of a secret that has a value, the current use stays until the user approves the change in Settings.
