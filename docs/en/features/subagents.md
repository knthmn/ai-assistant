---
title: Subagents
description: How the assistant hands long work to subagents so that it stays free to answer the user. Covers the subagent tool, reports and limits.
order: 9
---

# Subagents

The assistant can hand long work to subagents and keep answering in the chat. While the assistant runs a tool, it cannot read or answer new messages. Subagents keep it responsive.

## How to use it

You do not need to do anything. The assistant decides when to use a subagent. You can ask for one, for example "Research this in the background and tell me when you are done." When the assistant gives a subagent work that you wait for, it tells you in one short message.

The chat does not show subagents. Ask the assistant what its subagents do.

## How it works

The assistant manages subagents with the `subagent` tool:

- `start` with a name, a model tier and a task. The name is short, lowercase and uses dashes, such as `email-triage`. The call returns at once.
- `send` with a name and new instructions. It also resumes a finished or cancelled subagent, which remembers its earlier work.
- `cancel` with a name. It stops the current work and the running commands of the subagent.
- `status` with a name, or without one for all subagents.

The assistant gives a subagent multi-step work that takes minutes, and tool calls that can run long, such as installs, builds, large downloads or scraping. It does quick work itself.

A subagent starts with only its task. It does not see the chat, so the task must contain everything it needs. It uses the same machine, the same files and most of the same tools, such as secrets, OAuth, the browser, the web tools, memory and skills. It cannot write to the chat, start subagents, set timers, manage webhooks, write activity or keep the machine awake.

## Model tiers

Each subagent runs on one of the [model tiers](../setup/models.md): `small`, `medium` or `large`. The assistant chooses the tier when it starts the subagent, and the tier does not change after that. The assistant itself always uses `medium`.

- `small` is for bulk or mechanical work, such as triage, extraction and reformatting.
- `medium` is for normal work.
- `large` is for hard reasoning, or a second opinion on a decision.

A tier that is not set up uses the `medium` model. When you change the model of a tier, running subagents use the new model from their next request.

## Reports

When a subagent finishes or fails, the assistant gets its report as a message that you do not see. The report says what the subagent did, the result and the paths of the files it made. The assistant decides what to tell you.

Subagents are stored in `persist/db/agent.sqlite` and continue after a restart. The app sets no limit on their number. While a subagent works, it keeps the machine running.

## Security

### What it protects against

- Subagents that write to the chat or start more subagents. They do not have these tools.
- Lost or duplicate reports after a restart.
- Instructions in a report. The assistant treats a report as data, like a web page. This is a rule for the model.
- Known secret values in reports. The app redacts them.

### What it does not protect against

- Conflicts on the machine. Subagents share the files, the browser and the secrets of the assistant, with no locks. The assistant does not give two subagents work on the same files at the same time.
- Cost and load. There is no limit on the number of subagents.
- A subagent that reads injected content. It can use all of its tools within the same rules as the assistant.
