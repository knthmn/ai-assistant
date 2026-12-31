---
title: Watches
description: How Gmail, Outlook and Notion wake the assistant, the watch tool, filters, faster delivery and what happens to missed mail. Read before creating or changing a watch.
order: 16
---

# Watches

A watch wakes the assistant when a new message, Notion comment or page edit matches its filters, for example an invoice or a change to a booking. It has a connection, filters and an instruction. The app checks the filters without a model.

## How to use it

For mail, connect a [Google or Outlook account](connections.md) with Read on. Then ask the assistant, for example "When an invoice from my energy company arrives, note the amount and the due date."

For Notion, [set up watches](#notion) and ask, for example, "When someone comments on the launch checklist, tell me which decisions need a reply."

Settings > Triggers lists watches and their folders. The watch search includes folder names. Open one for its account, filters, instruction and last match, or to delete it. To change one, ask the assistant. Watches with a problem come first and say how to fix it.

Mail is checked every {{watches.interval}}. For faster delivery the provider needs to reach the app over public HTTPS. The regular check continues because providers can delay or drop notifications.

- Gmail: open the account in Settings > Account and Secrets and select Set up faster delivery. The dialog shows the steps in Google Cloud.
- Outlook: setup is automatic. Microsoft reports an average delay under a minute and a maximum of three minutes. If the provider cannot reach the app, Settings shows that mail is checked every {{watches.interval}}.

## Notion

1. Open a [Notion connection](connections.md#connect-notion) in Settings > Account and Secrets. Turn on Read. Choose Set up watches. The app needs a public HTTPS address.
2. In [Notion](https://app.notion.com/developers/connections), open the same connection. In Webhooks, add a subscription with the address from Settings. Choose `comment.created`, `page.content_updated` and `page.properties_updated`. For comments, also enable Read comments under Configuration.
3. Copy the verification token from Settings into Notion. After Notion accepts it, select Enable watches in Settings. The app relies on your confirmation. It cannot check the subscription in Notion.

Keep the address and token private. Exclude the address from proxy logs. The address accepts one token during setup. You can resume for {{watches.notionSetup}}. After that, start again. Reset setup revokes the address. Deleting the last watch stops reads, but keeps the subscription. After a reset or disconnect, delete the old subscription in Notion.

### What matches

Each watch covers one page, including a database row, but not its subpages or linked pages. The watch follows renames. It counts activity by people, including you, but not bots alone.

- `notion.comment`: a new comment, including a reply, a comment on a block or property, or a suggested edit that Notion exposes as a comment. Editing or deleting a comment does not count.
- `notion.edit`: a change to page content or properties, including the title and status. Notion can combine edits or send them out of order.

Each readable match wakes the assistant once per watch. A content notification and a property notification mean two wakes. Conditions on authors, properties or text go in the instruction and still cost a wake.

The app checks the signature and saves each match before acknowledging it. Matches survive a restart. The app ignores duplicate event IDs and reads the page when the assistant is free. The untrusted block includes the connection, page link, title, event type, time and author IDs. A comment adds its location, comment and discussion IDs and a preview. An edit adds changed IDs and a preview of the latest readable values, not a diff. Files are omitted. Use `notion_read` for more.

### If notifications stop

The connection shows the last signed notification, even when nothing matched. The app does not poll for changes. Check the subscription in Notion if events are missing. The app cannot detect notifications that never arrived.

- Turning off Read, a rejected token or a reset pauses the connection's watches. Turn on Read, replace the token or finish setup to resume.
- If the app cannot read a page or its comments, it pauses affected watches. Restore access in Notion, then select Retry in Triggers. A missing comment on a readable page is skipped.
- Pausing or switching pages discards pending matches. There is no backfill. For temporary read errors the app retries for up to {{watches.notionRetry}}, then shows a warning in Triggers without waking the assistant.

## Using the watch tool

The assistant and its agents manage watches with the `watch` tool. They do this without asking for approval, and only when your request calls for it.

- `create`: `connection`, `name`, `instruction` (at most {{watches.instructionMaxLength}} characters) and optional mail filters. For Notion, give `event` (`notion.comment` or `notion.edit`) and `page` (one link or ID) instead.
- `update`: the `id` and the fields to change. An empty list removes a filter or resets `folders` to Inbox. The connection and event cannot change.
- `list`: all watches with their filters, last match and problem.
- `delete`: the `id`. Matches that have not reached the assistant are dropped.

The app keeps at most {{watches.max}} watches. It adds an entry to [Activity](activity.md) when a watch is created, edited or deleted.

### Mail filters

All filters that are set must match. One matching value per filter is enough, except for the Gmail restrictions below. Each non-folder filter takes up to {{watches.filterValuesMax}} values.

- `folders`: up to {{watches.foldersMax}} Gmail labels or Outlook folders, without subfolders. Use `mail_search` with `labels` for names and IDs. For Outlook use the full path or `folder:<id>`. Omitting the list on creation or passing an empty list selects Inbox. Omit `folders` on update to keep the selection, or supply the entire replacement list.
- `from` and `to`: an address, or a domain such as `example.com` with its subdomains. `to` also covers Cc. Display names are ignored.
- `subject`: words or phrases. Upper and lower case are ignored.

There is no filter on the text of the mail. Put such conditions in the instruction. A watch without `from`, `to` and `subject` matches all new mail in its selected folders.

Include Spam or Trash only when requested. Outlook calls them Junk Email and Deleted Items. Either can be watched alone or with other folders. For example, use `folders: ["Inbox", "Spam"]` on Gmail to catch bills misclassified as spam. A Gmail message in Spam or Trash requires that label even if another watched label also matches. If both apply, select both. Drafts, Sent and Outbox are blocked. Mail sent from this account never matches.

Only mail received after watch creation counts, even in folders added later. The app checks the other filters at the first eligible appearance in any watched folder. Adding a folder does not start a separate scan, but can match mail already there if the provider reports it. Trash includes direct deliveries and later deletions, including by the assistant. Deleting, moving or relabeling matched mail never wakes the same watch twice.

To avoid treating a restored label as new mail, the app keeps a fingerprint of the message ID for mail that appeared but did not match. It does not keep the contents of that mail. Deleting the watch clears these fingerprints.

### Mail wakes

Each matching message wakes the assistant once per watch. The input has the watch name and the instruction, then the connection, message ID, folder, sender, recipients, subject, time and a short preview in a block marked untrusted. The assistant uses `mail_read` for the full message.

If the assistant is busy, the wake waits until its current run ends. It keeps the instruction and folder from the match. For simultaneous Gmail labels, Spam takes priority, then Trash, then selection order. A watch adds nothing to the chat. The assistant decides whether to tell you.

### Pauses and missed mail

- Lost sign-in, a rejected client, an expired Microsoft secret or missing administrator approval: the watches of the account pause. They catch up after you fix it.
- Read is off: the watches pause. Mail that arrives in that time is skipped.
- A folder was deleted: Settings names it. The watch keeps checking its remaining folders. If none remain, it pauses until the assistant sets another folder.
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

- A watch that gets more access. It needs the Read switch and cannot change a switch. The app checks this when it saves the watch, reads content and wakes the assistant. An instruction to send a reply still needs Send.
- Forged notifications. They cannot start a check, and a repeated notification cannot wake the assistant twice.
- Instructions in mail, pages and comments. The content is in a block marked untrusted. This is a rule for the model.

### What it does not protect against

- Forged senders. A `from` filter does not prove who sent the mail. Spam wakes warn the assistant that the sender may be forged, but still run without approval.
- A prompt-injected assistant. With Send on, a malicious mail that matches a watch could try to make the assistant send private mail, and nothing asks you first. Keep Send and Use in commands off to prevent this.
- A watch that you did not ask for. The app does not enforce that a request came from you. Check Activity and Settings > Triggers.
