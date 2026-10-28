---
title: Web search and page reading
description: The web_search and web_fetch tools, the search providers and the limits of page reading.
order: 14
---

# Web search and page reading

The assistant searches the web with `web_search` and reads pages with `web_fetch`. Both tools run in the server, not in the VM.

## How to use it

Ask the assistant a question that needs current information, or give it a link to read. The assistant cites its sources.

Pick the search provider in Settings > General: Exa (the default) or Brave. Exa works without a key through its free, rate-limited hosted service. Add an Exa key to use your own account's limits. Brave needs an API key. Keys are write-only in Settings, and switching providers keeps each provider's key. A change applies to the next search, without a restart.

## How it works

The settings and keys are in `persist/config/web.json` (mode `0600`), so they are backed up with `persist/`. The keys never enter the VM.

`web_fetch` needs no search key and no VM. It returns the main content of an HTML page as Markdown, and plain text and JSON as they are. A request has a {{web.fetchTimeout}} deadline, a {{web.fetchDownloadLimit}} download limit and a {{web.fetchOutputLimit}} output limit. Truncated content says so. It does not run JavaScript or read PDFs. For those, the assistant uses the [browser](browser.md) or tools on its machine.

`web_fetch` refuses private, loopback and other non-public addresses, and the host name and addresses of the app (`ORIGIN`), also after DNS resolution and redirects. Other sites on the app's public IP address are refused too. `bash` in the VM has HTTP and HTTPS access, except to private addresses and the app (see [The assistant's machine](machine.md#network)).

## Security

### What it protects against

- Requests from `web_fetch` to private networks, cloud metadata addresses and the app, also through DNS tricks and redirects.
- Search keys in the VM or in the model's context.
- Very large, slow or compressed responses.

### What it does not protect against

- Prompt injection in pages and search results. The assistant treats them as data, but this is a rule for the model.
- Logs of your searches at the search provider.
- A second provider request and its cost when a restart interrupts a search.
- Requests from the VM. Commands in `bash` do not use the checks of `web_fetch`.
