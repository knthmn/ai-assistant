---
title: Activity
description: The record of the assistant's work in Monitoring > Activity, its levels and how it differs from the chat.
order: 3
---

# Activity

The assistant records the work it did in Monitoring > Activity, separate from the chat. It writes one short Markdown summary per workflow with the `log_activity` tool, with one level, from low to high:

- verbose (shown as Detail): why the assistant took no action on a background input, for example an email that needed nothing,
- info: completed or meaningful background work,
- warning: partly done, or something to look at,
- failure (shown as Failed): the workflow did not complete.

The page has a Minimum level filter and shows Info and above by default; select Detail and above to see verbose entries. Search covers all levels unless you select Warning and above or Failed only.

Activity never sends a notification. When a failure needs the user, the assistant also sends an attention message in the chat. The assistant can search the activity with `activity_search`. Subagents cannot write to or search the activity. Entries are written by the assistant, so they are not a complete audit of its tool calls. Activity is stored in the `activity` table of the app database and is not deleted automatically.
