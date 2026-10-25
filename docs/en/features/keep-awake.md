---
title: Keep the machine awake
description: How the assistant keeps its machine running for background work with a keep-awake lease, and the limits of a lease.
order: 11
---

# Keep the machine awake

The assistant's machine stops after `sandbox.idleStopSeconds` (default {{sandbox.idleStop}}, configurable) without use, and its background processes stop with it. For long background work, such as a build, a download or a server, the assistant keeps the machine awake with a lease.

## How to use it

Ask the assistant to start long work in the background, for example "Download these videos and tell me when they are done." The assistant takes a lease when the work needs one. Monitoring > Activity shows each change of the lease.

## How it works

The assistant uses two tools:

- `keep_machine_awake` with the minutes the work needs and a short reason. It starts the machine if it is stopped. A new call replaces the current lease, so the assistant uses it to renew the lease or to change its time.
- `release_machine` ends the lease when the work is done. The machine then stops after `sandbox.idleStopSeconds` without use (see [Stops and saves](machine.md#stops-and-saves)).

There is one lease at a time. A lease lasts at most `sandbox.maxKeepAwakeMinutes` (default {{sandbox.maxKeepAwake}}, configurable). The assistant can renew it without a limit. The assistant's prompt shows the current lease and when it ends.

When a lease ends, the assistant gets a message that starts with its local time, then a `[keep-awake]` line. You do not see it. The machine stays awake for {{keepAwake.grace}} more, so the assistant can check the work and renew the lease if the work still runs.

The lease is in memory only. A stop of the machine or a restart of the app ends it without a message, and the machine's processes stop. The assistant keeps results in `/persist`. Subagents cannot keep the machine awake.

## Security

### What it protects against

- A machine that runs forever by mistake. Each lease has a maximum time, there is only one lease, and a restart ends it.
- A machine that stops before the assistant can handle the end of a lease.

### What it does not protect against

- Cost and exposure of a machine that the assistant keeps running. The assistant can renew a lease again and again, also when it is prompt-injected.
- Background work after a crash or a restart. The lease is not restored.
