---
title: Activity
description: The record of the assistant's work in Monitoring > Activity, its levels and how it differs from the chat.
order: 5
---

# Activity

The assistant records the work it did in Monitoring > Activity, separate from the chat. The chat is for communication with you. Activity is a history of the assistant's work, mainly background work, and it never sends a notification.

## How to use it

Open Monitoring > Activity. The page shows the newest entries first and updates live. It has a Minimum level filter and shows Info and above by default. Select Detail and above to see verbose entries. Search covers all levels unless you select Warning and above or Failed only.

You can ask the assistant what it did, for example "What did you do with the GitHub webhook yesterday?". It searches the activity to answer.

## How it works

The assistant writes one short Markdown summary per task or workflow with the `log_activity` tool. It does not log each step or routine reads. Each entry has one level, from low to high:

- verbose (shown as Detail): why the assistant took no action on a background input, for example an email that needed nothing,
- info: completed work or meaningful background work,
- warning: partly done, or something to look at,
- failure (shown as Failed): the workflow did not complete.

Each new entry also stores the [thread](threads.md) with your message that the work was used to respond to, or none, for example for scheduled work. Older entries have none.

When a warning or a failure needs you now, the assistant also sends an attention message in the chat. For a background input that needs no action, the assistant can finish without an entry.

The assistant searches the activity with `activity_search`. Agents cannot write to or search the activity. Activity is stored in the `activity` table of `persist/db/app.sqlite` and is not deleted automatically.

## Security

### What it protects against

- Interruptions. Activity never sends a notification.

### What it does not protect against

- Missing or wrong entries. The assistant writes the entries, so Activity is an explanation of its work, not a complete audit of its tool calls.
- A prompt-injected assistant that hides what it did. Activity does not record tool calls by itself.
