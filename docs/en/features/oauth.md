---
title: OAuth accounts
description: How the assistant declares OAuth integrations, how the user approves them and links accounts, how commands use the tokens, and the approval rules. Read before declaring or using an OAuth integration.
order: 16
---

# OAuth accounts

OAuth integrations link your accounts at other services, such as an email or calendar provider, to the assistant. The assistant declares the integration. You approve it, add the client registration and connect your accounts in Settings. The server keeps the tokens and gives the VM only what the integration allows.

## How to use it

1. Ask the assistant to set up access. For Gmail, Google Calendar, Drive, Sheets, Outlook and Notion, use [Connections](connections.md) instead.
2. Register an OAuth app (a client) at the service. The assistant can tell you how.
3. Open Settings > Account and Secrets. Review and approve the configuration, then open the service under OAuth services.
4. Register the redirect URI that Settings shows with the service. Select Edit client and enter the client ID and, if the service needs one, the client secret.
5. Select Connect account and sign in at the service. You can connect more than one account to one integration.
6. Tell the assistant in the chat that it is done.

In Settings you can also rename, reconnect and disconnect accounts, turn off reveal access and remove an integration. Only you can disconnect accounts and remove integrations. Removal asks the service to revoke the tokens if the integration has a revocation endpoint. This can also affect other links that use the same client at the service.

## How it works

### Declaring

There are no presets for services. The assistant reads the current OAuth documentation of the service and declares a generic configuration with `declare_oauth_integration`:

- `key`: a short lowercase name, such as `mail`. A removed integration's key cannot be used again.
- `description`: a text for you.
- `scopes`: the scopes that the task needs, at most {{oauth.scopesMax}}.
- `configuration`: the authorization and token endpoints (or an OpenID Connect discovery URL that fills them in), the client authentication, PKCE, extra parameters, the token request and response format, the token lifetime, the identity lookup (an OpenID Connect ID token, a userinfo endpoint or none), the API hosts (at most {{oauth.apiHostsMax}}) and `allowReveal`.

Endpoints use HTTPS. A declaration has at most {{oauth.declarationMaxSize}}. The app keeps at most {{oauth.integrationsMax}} integrations with at most {{oauth.accountsMax}} accounts each. API hosts follow the same rules as [secret hosts](secrets.md#host-patterns). A declaration never contains client credentials or tokens.

`list_oauth` shows the integrations, their approval state, the accounts, the granted and missing scopes and safe error codes. It never returns credentials or tokens.

### Approval

- A new integration waits for your approval.
- A changed list of scopes and a changed description apply at once. The scope list replaces the requested list. The consent screen of the service is the approval. Removing a scope does not revoke a permission that the service already granted.
- All other changes, such as endpoints, API hosts and reveal access, wait for your approval.
- When you approve a configuration change, the accounts lose their tokens and need a reconnect. Their references stay. Only changes of the API hosts, reveal access, the discovery URL, the reconnect error codes and the scope parsing options keep the tokens. A change of the identity lookup also resets the account identities.
- A new client ID also needs a reconnect. A new client secret alone keeps the links.

### Accounts and references

Each account has a reference `oauth:<key>/<number>`, such as `oauth:mail/1`. A reference never changes, and numbers are not reused. Partial grants stay usable. When an account misses scopes, the assistant asks you to reconnect only that account.

### Using

- Inject: a `bash` call binds the reference in its `secrets` parameter, such as `{"TOKEN": "oauth:mail/1"}`. The command gets a placeholder. On HTTPS requests to the approved API hosts, the server refreshes the access token when needed and puts it into the headers and the query parameters.
- Reveal: for a token that a command must handle itself, for example in a request body, the integration declares `allowReveal`, and you approve it. The machine reaches only HTTP and HTTPS services, so protocols such as IMAP with XOAUTH2 do not work from it. A `bash` call then binds `{"TOKEN": {"oauth": "oauth:mail/1", "mode": "reveal"}}`. The command gets the current access token. The token can expire during a long command. A new command gets a fresh token.

The VM gets only access tokens. Programs in the VM use them without a client secret or a refresh token. A token for one API does not always work for another. The assistant then declares a separate integration with the right scopes and resource parameters.

The server refreshes tokens only when a command needs them. If the service rejects the refresh token, the account needs a reconnect. Network errors fail only that use. Exact token values in tool output are redacted like [secrets](secrets.md#redaction).

The redirect goes to the public page `/oauth/callback`. The session cookie is not sent on a redirect from another site, so the page finishes the sign-in with a separate request from your signed-in browser.

## Security

### What it protects against

- Client secrets, refresh tokens and ID tokens in the VM, the tool output or the transcript. They stay on the server.
- Changes of endpoints, hosts or reveal access without your approval.
- Tokens sent to hosts that are not approved, over plain HTTP or through a redirect.
- Forged or replayed sign-in redirects. Each sign-in has a random state that works once, belongs to your session and uses PKCE unless the approved configuration turns it off.
- Lost tokens and old tokens when a refresh, a disconnect and a reconnect happen at the same time.
- Server requests for discovery, tokens and identity to private addresses.

### What it does not protect against

- Deliberate copies of a revealed token. Approved hosts do not protect a revealed value.
- Misuse of granted scopes against an approved API.
- Changed or encoded tokens in output. Redaction finds exact values only, and replaced tokens only until the server restarts.
- Copies in the VM and requests already sent after a disconnect. Revocation at the service is best effort.
- Integrations that share one client at the service. They can share grants, and revocation can affect all of them.
- A different person on reconnect when the integration has no identity lookup. Settings warns about this.
