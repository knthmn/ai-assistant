---
title: The assistant's machine
description: The assistant's own Debian VM, its paths, what survives a restart, its network, when it stops and how to reset it.
order: 11
---

# The assistant's machine

The assistant has its own Debian 13 machine: a [Gondolin](https://github.com/earendil-works/gondolin) micro-VM that the server starts on the first tool call. The assistant works in it with the `read`, `write`, `edit` and `bash` tools, as root. It can install software with apt, uv, mise or npm.

## How to use it

Ask the assistant to do work that needs a computer, for example "Convert these photos to PDF" or "Write a script that checks my website every day." To give it your files, put them in `mounts/` (see [Paths](#paths)). The assistant changes files in `/mounts` only when you ask.

Build the guest image once before the first use (see [Install with Docker](../setup/install.md)).

## How it works

### Paths

| Path in the VM | On the host                | Notes                                                                                                          |
| -------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `/`            | `local/sandbox/root.qcow2` | Installed software. Not backed up, and lost when the machine is reset. `/root` is the home and working folder. |
| `/workspace`   | `persist/workspace/`       | The assistant's own folder. Backed up. The assistant keeps everything that must last here.                     |
| `/mounts`      | `mounts/`                  | Your files. Use real folders or bind mounts, not symbolic links.                                               |
| `/app/skills`  | `persist/skills/`          | The assistant's [skills](skills.md).                                                                           |
| `/app/browser` | `persist/browser/`         | The [browser](browser.md) profile.                                                                             |
| `/app/uploads` | `persist/uploads/`         | Files from the chat. Read-only.                                                                                |
| `/app/docs`    | `local/docs/`              | This documentation. Read-only.                                                                                 |
| `/app/bin`     | `local/bin/`               | The app's commands, such as the browser scripts. Read-only. They come with each version of the app.            |
| `/tmp`         | VM memory                  | Lost when the VM stops. At most a quarter of `sandbox.memory`.                                                 |

The folders in `/app` belong to the app: the app defines what they contain and how they are laid out. `/workspace` has no fixed layout. The assistant sees only these paths. The server never gives it host paths.

When the main assistant reads a file in `/app/skills` or `/app/docs` with `read`, the server reads it from the host folder and does not start or wait for the VM. The tool, the paths and the output are the same as a read in the VM. Such a read stays inside its folder: a symbolic link that points outside it fails like a missing file, and so does an absolute link to a VM path, such as `/app/skills/other/SKILL.md`; use relative links inside skills. Host reads work only on Linux hosts; on other hosts the assistant reads these folders in the VM. Agents that the assistant starts, and `write`, `edit` and `bash`, always use the VM.

### Stops and saves

The VM stops after `sandbox.idleStopSeconds` (default {{sandbox.idleStop}}, configurable) without a tool call or a reply in progress. When that time ends and the [browser](browser.md) has open tabs, the VM stays up and the server checks again after the same time. An empty tab does not count. When the server cannot read the tabs, it also checks again, and stops the VM after three failed checks in a row. A running VM holds its memory (`sandbox.memory`) on the host. Background processes and `/tmp` do not survive a stop. To keep long background work running, the assistant can keep the machine awake (see [Keep the machine awake](keep-awake.md)).

The VM saves its disk to `local/sandbox/root.qcow2` when it stops and when the server shuts down (SIGTERM or SIGINT). Each save copies everything the assistant installed, so a large disk makes saves slower. The server logs the duration and size of each save. Changes since the last save are lost if the server crashes.

### Hang recovery

The server checks that the VM answers every {{sandbox.healthCheck}} while it runs, and also when the connection to the VM fails to start, when the open-tab check times out, and when a save does not finish in time. A check runs `true` in the VM and waits {{sandbox.healthTimeout}}. When the VM does not answer, the server kills it and saves its disk without the VM's help, like a power cut: the files on disk stay, and the file system repairs itself at the next start, but a file that was being written can be incomplete. Then it adds a warning to Monitoring > Activity, and the next tool call starts the VM again. If even that save fails, the server moves the disk to `local/sandbox/crashed.qcow2` for manual recovery and the next start uses the last good save.

### Memory

At each start, the VM gets a compressed swap in memory (zram, half of `sandbox.memory`) and earlyoom, a low-memory killer. When free memory and free swap run low, earlyoom stops a process before the VM runs out of memory: Chromium first. The processes that connect the server to the VM are never chosen, so the server can always reach the VM. The browser profile keeps logins, but the state of open pages is lost. `/tmp` is limited to a quarter of `sandbox.memory`. Images built before this feature have no zram tools or earlyoom; the VM starts without them and the server logs it.

### Network

The VM reaches the internet only through HTTP and HTTPS: HTTP/1.1 requests and WebSocket upgrades. The host handles every connection. Connections use HTTP/1.1: clients that negotiate HTTP/2 fall back to it. Clients that need HTTP/2 without negotiation, for example gRPC, and HTTP/3 do not work. Other TCP protocols such as SSH, SMTP or IMAP, and UDP other than DNS, do not work either. The VM cannot reach:

- private and loopback addresses, except private addresses of the host names in `sandbox.allowedInternalHosts` (see [Configuration and data](../setup/configuration.md#configjson)),
- the app's host name (`ORIGIN`) and the addresses of the machine the server runs on (in Docker, the container),
- requests whose `Host` header does not match the URL.

Other sites on the same addresses as the app, for example behind the same CDN, stay reachable. The server answers only requests for its own host name (see [Install with Docker](../setup/install.md#reverse-proxy)), so another name or a raw address does not reach the app. Other public services on the Docker host's public address are reachable, as they are from the internet.

The server inspects HTTPS requests from the VM to put secret values into them (see [Secrets](secrets.md)). The VM trusts the server's certificate authority for this.

The browser's proxy at `browser-proxy.internal:3128` is the exception (see [Browser](browser.md#how-it-works)). It accepts only `CONNECT` tunnels to port 443 of public addresses, with the same blocked destinations as above. Any program in the VM can use it, but the server does not put secret values into tunnelled requests.

### Requirements

The VM needs hardware acceleration: HVF on macOS, `/dev/kvm` on Linux. Without it, tool calls fail with the reason. Set `sandbox.allowSoftwareEmulation` in `config.json` to run it about ten times slower instead. `sandbox.memory`, `sandbox.cpus` and `sandbox.diskSize` set the VM size (see [Configuration and data](../setup/configuration.md#configjson)).

The server sets `TMPDIR` to `local/tmp/`. On Linux, Gondolin puts the running VM disk and the VM sockets there, so `DATA_DIR` must be at most 59 bytes long. On macOS, Gondolin keeps the running VM disk and its sockets in `/tmp`.

### Reset

A saved disk keeps the image it was made from. A new image applies after a reset: stop the server and delete `local/sandbox/root.qcow2`. This removes everything the assistant installed or saved outside `/workspace` and the folders in `/app`.

## Security

### What it protects against

- Access to host files other than the mounted folders. The assistant never gets host paths.
- Access from the VM to the app, to the server's machine and to private networks, also with `curl` in `bash`.
- Changes to chat files and to this documentation. They are read-only.
- A silent slowdown. Without hardware acceleration, the VM does not start unless you allow software emulation.

### What it does not protect against

- Anything the assistant does inside the VM. It is root there, and it can send anything in the VM to the internet: files in `/workspace`, `/mounts` and `/app`, and revealed secrets.
- Changes to your files in `/mounts`. The folder is writable. Only the assistant's rules limit changes.
- Services that are reachable from the internet, including other public services on the same host or CDN as the app.
- Changes lost in a crash between two saves, and incomplete files after a hang recovery.
- Bugs in Gondolin or QEMU. The Docker deployment adds a second layer with `--cap-drop ALL` and `no-new-privileges`.
