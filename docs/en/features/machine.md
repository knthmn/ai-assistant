---
title: The assistant's machine
description: The assistant's own Debian VM, its paths, what survives a restart, when it stops and how to reset it.
order: 6
---

# The assistant's machine

The assistant has its own Debian 13 machine: a [Gondolin](https://github.com/earendil-works/gondolin) micro-VM that the server starts on the first tool call. The assistant works in it with the `read`, `write`, `edit` and `bash` tools, as root. It can install software with apt, uv, mise or npm.

## Paths

| Path in the VM | On the host                | Notes                                                                  |
| -------------- | -------------------------- | ---------------------------------------------------------------------- |
| `/`            | `cache/sandbox/root.qcow2` | Installed software. Not backed up, and lost when the machine is reset. |
| `/persist`     | `persist/sandbox/`         | Backed up. The assistant keeps everything that matters here.           |
| `/mounts`      | `mounts/`                  | The user's files. Use real folders or bind mounts, not symbolic links. |
| `/uploads`     | `persist/uploads/`         | Files from the chat. Read-only.                                        |
| `/app/docs`    | `cache/docs/`              | This documentation. Read-only.                                         |
| `/tmp`         | VM memory                  | Lost when the VM stops.                                                |

The assistant sees only these paths. The server never gives it host paths.

## Stops and saves

The VM stops after `sandbox.idleStopSeconds` (default {{sandbox.idleStop}}) without a tool call or a reply in progress. Background processes in the VM do not survive a stop. To keep long background work running, the assistant can keep the machine awake for at most `sandbox.maxKeepAwakeMinutes` (default {{sandbox.maxKeepAwake}}) at a time.

The VM saves its disk to `cache/sandbox/root.qcow2` when it stops and when the server shuts down (SIGTERM or SIGINT). Each save copies everything the assistant installed, so a large disk makes saves slower; the server logs the duration and size of each save. Changes since the last save are lost if the server crashes.

## Requirements

Build the guest image once (see [Install with Docker](../setup/install.md)). The VM needs hardware acceleration: HVF on macOS, `/dev/kvm` on Linux. Without it, tool calls fail with the reason. Set `sandbox.allowSoftwareEmulation` in `config.json` to run it about ten times slower instead. `sandbox.memory`, `sandbox.cpus` and `sandbox.diskSize` set the VM size.

The server sets `TMPDIR` to `scratch/sandbox/`. On Linux, Gondolin puts the VM sockets there, so `DATA_DIR` must be at most 53 bytes long. On macOS, Gondolin keeps the running VM disk and its sockets in `/tmp`.

## Reset

A saved disk keeps the image it was made from. A new image applies after a reset: stop the server and delete `cache/sandbox/root.qcow2`. This removes everything the assistant installed outside `/persist`.
