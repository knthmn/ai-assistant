---
title: Web search and page reading
description: The web_search and web_fetch tools, the search providers and the limits of page reading.
order: 8
---

# Web search and page reading

The assistant has the `web_search` and `web_fetch` tools. Pick the default search provider in Settings > General: Exa (the default) or Brave. Exa works without a key through its free, rate-limited hosted service; add an Exa key to use your own account's limits. Brave needs an API key. Keys are write-only in Settings, and switching providers keeps each provider's key. A change applies to the next search, without a restart.

The settings and keys are in `persist/config/web.json` (mode `0600`), so they are backed up with `persist/`. Search and page reading run in the server, not the VM, so the keys never enter the VM.

`web_fetch` needs no search key and no VM. It returns the main content of an HTML page as Markdown, and plain text and JSON as they are. A request has a {{web.fetchTimeout}} deadline, a {{web.fetchDownloadLimit}} download limit, and a {{web.fetchOutputLimit}} output limit; truncated content says so. It does not run JavaScript or read PDFs. It refuses private, loopback and other non-public addresses, and the host name and addresses of the app (`ORIGIN`), also after DNS resolution and redirects. Other sites on the app's public IP address are refused too. `bash` in the VM keeps open network access, except for private addresses and the app (see [Browser](browser.md)). A search that a restart interrupts can run again and cost a second provider request.
