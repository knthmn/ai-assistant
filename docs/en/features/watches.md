---
title: Watches
description: How Gmail and Outlook wake the assistant, the watch tool, filters, faster delivery and what happens to missed mail. Read before creating or changing a watch.
order: 16
---

# Watches

A watch wakes the assistant when new mail matches its filters, for example an invoice or a change to a booking. It has an account, filters and an instruction. The app compares mail with the filters without a model, so mail that does not match costs nothing.

## How to use it

Connect a [Google or Outlook account](connections.md) with Read on. Then ask the assistant, for example "When an invoice from my energy company arrives, note the amount and the due date."

Settings > Triggers lists the watches. Open one for its account, filters, instruction and last match, or to delete it. To change one, ask the assistant. Watches with a problem come first and say how to fix it.

Mail is checked every {{watches.interval}}. For faster delivery the provider needs to reach the app over public HTTPS. The regular check continues because providers can delay or drop notifications.

- Gmail: open the account in Settings > Account and Secrets and select Set up faster delivery. The dialog shows the steps in Google Cloud.
- Outlook: setup is automatic. Microsoft reports an average delay under a minute and a maximum of three minutes. If the provider cannot reach the app, Settings shows that mail is checked every {{watches.interval}}.

## How it works

### The watch tool

The assistant and its agents manage watches with the `watch` tool. They do this without asking for approval, and only when your request calls for it.

- `create`: `connection`, `name`, `instruction` (at most {{watches.instructionMaxLength}} characters) and optional filters.
- `update`: the `id` and the fields to change. An empty list removes a filter. The connection cannot change.
- `list`: all watches with their filters, last match and problem.
- `delete`: the `id`. Matches that have not reached the assistant are dropped.

The app keeps at most {{watches.max}} watches. It adds an entry to [Activity](activity.md) when a watch is created, edited or deleted.

### Filters

All filters that are set must match. Each has at most {{watches.filterValuesMax}} values, and one matching value is enough.

- `folder`: one Gmail label or Outlook folder, without subfolders. The default is the inbox. For Outlook, use the full path or `folder:<id>` from `mail_search` with `labels`.
- `from` and `to`: an address, or a domain such as `example.com` with its subdomains. `to` also covers Cc. Display names are ignored.
- `subject`: words or phrases. Upper and lower case are ignored.

There is no filter on the text of the mail. Put such conditions in the instruction. A watch without `from`, `to` and `subject` matches all new mail in its folder.

A message matches when it first appears in the watched folder. Only mail received after the watch was created counts. Drafts, sent mail, spam and trash never match. To avoid treating a restored label as new mail, the app keeps a fingerprint of the message ID for mail that appeared but did not match. It does not keep the contents of that mail. Deleting the watch clears these fingerprints.

### Wakes

Each matching message wakes the assistant once per watch. The input has the watch name and the instruction, then the connection, message ID, sender, recipients, subject, time and a short preview in a block marked untrusted. The assistant uses `mail_read` for the full message.

If the assistant is busy, the wake waits until its current run ends. It keeps the instruction the watch had at the time of the match. A watch adds nothing to the chat. The assistant decides whether to tell you.

### Pauses and missed mail

- Lost sign-in, a rejected client, an expired Microsoft secret or missing administrator approval: the watches of the account pause. They catch up after you fix it.
- Read is off: the watches pause. Mail that arrives in that time is skipped.
- The folder was deleted: the watch pauses until the assistant sets another folder.
- The account is disconnected: its watches are deleted.
- The app was not running: it catches up when it starts.

If the provider no longer has the history since the last check, the app continues from the current state. It wakes the assistant once with the missed period, so that the assistant can tell you. Google usually keeps the history for at least a week.

After two consecutive failed checks, Settings > Triggers warns you on each affected watch. The app retries automatically and clears the warning on success. For persistent failures, check the server log for the HTTP status and, for Outlook, the Microsoft Graph error code. The failure log omits mail content.

### Faster delivery

#### Gmail

Google Cloud Pub/Sub sends a notification to `ORIGIN/api/webhooks/gmail/<connection>` when the mailbox changes. The app accepts it only with a token that Google signed for this address and the service account in Settings. The notification only starts a check. Nothing in it reaches the assistant. The app renews the registration at Google every day and ends it with the last watch of the account.

If Google rejects the topic or uses another service account, Settings shows that faster delivery stopped.

#### Outlook

The app subscribes to new mail in each watched folder and renews the subscription daily. Microsoft sends notifications to `ORIGIN/api/webhooks/outlook/<connection>`. The app checks the subscription ID and a secret that it gave Microsoft for that subscription. Only the app's own check of the folder can trigger a wake. It checks again on a missed notification and replaces lost subscriptions.

For a matching message the app reads the message flags separately to exclude mail you sent from another address on the same account.

Outlook can return at most 5,000 messages in a filtered check. If more messages arrive between checks, the watch can miss some. The app requests stable message IDs. Moving mail to a separate archive mailbox can still change the ID.

## Security

### What it protects against

- A watch that gets more access. It needs the Read switch and cannot change a switch. The app checks this when it saves the watch, reads mail and wakes the assistant. An instruction to send a reply still needs Send.
- Forged notifications. They cannot start a check, and a repeated notification cannot wake the assistant twice.
- Instructions in mail. The mail is in a block marked untrusted. This is a rule for the model.

### What it does not protect against

- Forged senders. A `from` filter does not prove who sent the mail.
- A prompt-injected assistant. With Send on, a malicious mail that matches a watch could try to make the assistant send private mail, and nothing asks you first. Keep Send and Use in commands off to prevent this.
- A watch that you did not ask for. The app does not enforce that a request came from you. Check Activity and Settings > Triggers.
