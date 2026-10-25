---
title: Timers
description: One-time and recurring timers that wake the assistant for reminders, follow-ups and recurring work.
order: 5
---

# Timers

The assistant can set timers for reminders, follow-ups and recurring work. A one-time timer has a local time; a recurring timer has a 5-field cron schedule that runs at most every {{timers.minInterval}}. The app keeps at most {{timers.max}} timers.

When a timer is due, the assistant gets its note as a follow-up message, after the work it is doing. The user does not see the wake, only what the assistant sends with `add_message`. The note is written as a complete instruction, because the assistant may not remember the conversation in which it set the timer.

At startup, each timer that came due while the app was not running wakes the assistant once, with how late it is and how many runs were missed, and the assistant decides whether to act.

Timers are stored in the `timer` table of the app database. Settings > Triggers lists the timers and can delete them. Timers use the time zone of the server (see [Configuration and data](../setup/configuration.md#time-zone)).
