---
title: Timers
description: One-time and recurring timers that wake the assistant for reminders, follow-ups and recurring work. Covers schedule formats, notes and limits.
order: 10
---

# Timers

Timers wake the assistant at a later time, for reminders, follow-ups and recurring work such as a daily summary.

## How to use it

Ask the assistant, for example "Remind me at 5 pm to call the bank" or "Every weekday at 8:00, summarize my new emails." You do not see the wake in the chat, only what the assistant sends to you.

Settings > Triggers lists the timers with their schedule and next run. Open a timer for its full note or to delete it. For more than 10 timers, search by note or schedule, or go through the pages of 10.

## How it works

The assistant manages timers with `set_timer`, `list_timers` and `cancel_timer`. `set_timer` without an ID makes a timer. With an ID, it changes only the given fields. A timer has a note and one schedule:

- `at`: a one-time local time as `YYYY-MM-DDTHH:mm`, such as `2026-03-14T17:00`.
- `cron`: a recurring 5-field cron schedule (minute, hour, day of month, month, day of week), such as `0 8 * * 1-5` for 08:00 on weekdays.

Times are in the time zone of the server (see [Configuration and data](../setup/configuration.md#time-zone)). The assistant works out relative times such as "in 2 hours" from the time of the latest message. A recurring timer runs at most every {{timers.minInterval}}. The app keeps at most {{timers.max}} timers. A note has at most {{timers.noteMaxLength}} characters.

When a timer is due, the assistant gets a message that starts with its local time, then a `[timer ID]` line and the note. It comes as a follow-up, after the work the assistant is doing. The assistant may not remember the conversation in which it set the timer, so the note is a complete instruction: what to do, for whom and why. When a recurring task continues from its last run, for example to report only new emails, the assistant keeps that state in a file under `/workspace` and names the file in the note. For long recurring work, the assistant uses an agent.

At startup, each timer that came due while the app was not running wakes the assistant once. A wake more than {{timers.lateAfter}} after its due time says Late, with how late it is and how many runs were missed. The assistant decides whether it still makes sense, for example it skips an outdated reminder or tells you that it is late. A one-time timer is deleted after it fires.

Timers are stored in the `timer` table of `persist/db/app.sqlite`. Agents cannot set timers.

## Security

### What it protects against

- A loop that wakes the assistant all the time. Recurring timers have a minimum interval, and the number of timers is limited.
- Double wakes after a crash or a restart.
- Clock jumps, sleep of the host and daylight saving time changes.

### What it does not protect against

- A wake that was already queued when you delete the timer. It still arrives.
- Timers while the app is not running. They fire once at the next start.
- A change of `TZ` before a restart.
- Live updates in Settings. Reload the page to see changes by the assistant.
