---
title: Keep the machine awake
description: How the assistant keeps its machine running for long background work with a keep-awake time, and how it checks the work or extends the time with a timer.
order: 12
---

# Keep the machine awake

The assistant's machine stops after `sandbox.idleStopSeconds` (default {{sandbox.idleStop}}, configurable) without use, unless the browser has open tabs, and its background processes stop with it. For background work that must run longer without use, such as a long build, a download or a server, the assistant sets a keep-awake time.

## How to use it

Ask the assistant to start long work in the background, for example "Download these videos and tell me when they are done." The assistant decides whether the work needs a keep-awake time and how long it is. Your [instructions](instructions.md) can tell it what you prefer, for example how long the machine may stay up. Monitoring > Activity shows each change.

## How it works

The assistant uses two tools:

- `keep_machine_awake` with the minutes the work needs and a short reason. It starts the machine if it is stopped. The machine then runs at least until that time, also when nothing uses it. A new call replaces the time.
- `release_machine` clears the time when the work is done. The machine then stops after `sandbox.idleStopSeconds` without use (see [Stops and saves](machine.md#stops-and-saves)).

A keep-awake time lasts at most `sandbox.maxKeepAwakeMinutes` (default {{sandbox.maxKeepAwake}}, configurable). The assistant's prompt shows the current time.

Nothing happens when the time ends. The machine stops then, unless it was used in the last `sandbox.idleStopSeconds`. To check the work or to extend the time, the assistant sets a [timer](timers.md) before the time ends. The timer wakes the assistant, and the assistant can call `keep_machine_awake` again.

The time is in memory only. A stop of the machine or a restart of the app clears it, and the machine's processes stop. The assistant keeps results in `/workspace`. Subagents cannot keep the machine awake.

## Security

### What it protects against

- A machine that runs forever by mistake. Each keep-awake time has a maximum, there is only one, and a restart clears it.

### What it does not protect against

- Cost and exposure of a machine that the assistant keeps running. The assistant can extend the time again and again with timers, also when it is prompt-injected.
- Background work after a crash or a restart. The time is not restored.
