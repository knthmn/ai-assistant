---
title: Activity
description: The Monitoring page, with what the assistant and its agents do now and the record of its finished work, its levels and how it differs from the chat.
order: 5
---

# Activity

The assistant records the work it did in Monitoring > Activity, separate from the chat. The chat is for communication with you. Activity is a history of the assistant's work, mainly background work, and it never sends a notification.

## How to use it

Monitoring opens on **Overview**. It shows:

- Now: what the assistant and each agent are doing, with the task, the current step, the tool activity, a link to Main chat or the [thread](threads.md) that the work belongs to, and the start time. An agent whose work you did not ask for in a message, such as a scheduled check, shows "No thread". A [waiting result](agents.md) appears separately as "Result on its way" and does not count as current work.
- Warnings and failures, last 7 days: how many there are, and the newest five.
- Latest work: the newest five entries for completed work.

**Activity** shows all entries by day, newest first, 20 per page. Each row shows the first lines, the level unless the work was completed, the time and the thread. Select an entry to read its full text. Close it or go back to return to the same place in the list.

The list hides skipped entries until you choose "All entries" in the Show filter. Search uses the same filters, so it does not cover skipped entries by default. When nothing matches, the page offers to include them. The Time filter limits the list to the last hour, 24 hours, 7 days or 30 days.

New entries appear at the top. While you read further down or have an entry open, the list stays still and shows "Show new entries". When the connection is lost, the page says when its information was last updated.

You can ask the assistant what it did, for example "What did you do with the GitHub webhook yesterday?". It searches the activity to answer.

## How it works

The assistant writes one short Markdown summary per task or workflow with the `log_activity` tool. It does not log each step or routine reads. Each entry has one level, from low to high:

- verbose (shown as Skipped): why the assistant took no action on a background input, for example an email that needed nothing,
- info (shown without a level): completed work or meaningful background work,
- warning: partly done, or something to look at,
- failure (shown as Failed): the workflow did not complete.

Each new entry also stores the [thread](threads.md) with your message that the work was used to respond to, or none, for example for scheduled work. Entries without a thread show "No thread". Entries show nothing when the thread was not recorded: entries from before threads were stored, and the notes about keeping the machine awake and moving messages.

When a warning or a failure needs you now, the assistant also sends an attention message in the chat. For a background input that needs no action, the assistant can finish without an entry.

The assistant searches the activity with `activity_search`. Agents cannot write to or search the activity. Activity is stored in the `activity` table of `persist/db/app.sqlite` and is not deleted automatically.

## Security

### What it protects against

- Interruptions. Activity never sends a notification.

### What it does not protect against

- Missing or wrong entries. The assistant writes the entries, so Activity is an explanation of its work, not a complete audit of its tool calls.
- A prompt-injected assistant that hides what it did. Activity does not record tool calls by itself.
