---
title: Agents
description: How the assistant hands most of its work to agents, one per topic, so that it stays free to answer the user. Covers the agent tool, the live status of agents in threads, reports and limits.
order: 9
---

# Agents

The assistant hands most of its work to agents and keeps answering in the chat. While the assistant runs a tool, it cannot read or answer new messages. Agents keep it responsive, and they keep the assistant's own context small, which keeps its answers focused.

## How to use it

You do not need to do anything. The assistant decides when to use an agent. You can ask for one, for example "Research this in the background and tell me when you are done."

While an agent works, the chat shows its live status (see [Live status](#live-status)). The assistant does not send messages that only say it started work. Ask the assistant for more about what its agents do.

## How it works

The assistant manages agents with the `agent` tool:

- `start` with a name, a model tier, a task, and optionally a `title`, a `thread` and `oneOff`. The name is short, lowercase and uses dashes, such as `email-triage`. The call returns at once.
- `send` with a name and new instructions, and optionally a new tier, `title` or `thread`. It also resumes a finished or cancelled agent, which remembers its earlier work. Sent to an agent that still works, the instructions join its work after its current tool calls finish.
- `interrupt` with a name and new instructions, and optionally a `title` or `thread`. It stops the agent's running tool calls at once, and the agent continues the same task with the new instructions. See [Interrupts](#interrupts).
- `thread` with a name and a thread, to change where the agent's live status shows without sending work.
- `cancel` with a name. It stops the current work and the running commands of the agent. The agent sends no report and waits until the next `send`.
- `status` with a name, or without one for all agents, the most recently used first. Each line shows the tier, whether the agent is one-off, whether it works, its thread, the time of its last task and the first line of its first task. For a working agent it also shows its live status as the chat shows it: the title, the current step with its detail and how long it has run, and the earlier steps.
- `peek` with a name. It lists the agent's latest tool calls, newest first, one line each: the tool, its arguments cut to {{agents.peekArgumentsMax}} characters, and how long it took or how long it has been running. It also shows the first {{agents.peekAnswerMax}} characters of an answer the agent is writing. It lists {{agents.peekDefault}} calls by default; `count` sets up to {{agents.peekMax}}, and `before` with a call reference from an earlier `peek` lists older calls.

## Interrupts

When you change work that an agent is doing, the assistant checks `status` or `peek` and chooses one of these:

- **Answer** a question from what it sees, and let the work continue.
- **Steer** with `send` when the current step can finish. The agent reads the new instructions after its current tool calls.
- **Interrupt** when the current step is now wrong or wasted.
- **Cancel** when the work is no longer wanted.

An interrupt works like this:

- The agent's running tool calls stop within a few seconds. Each returns its output so far with a note that it was stopped. A running command is killed; the agent starts it again if it still needs it.
- If the agent is writing an answer, it finishes that answer, and the tool calls the answer asks for are skipped.
- The agent keeps its context, reads the new instructions and continues the same task. It sends one report at the end, which covers the whole task.
- The result of `interrupt` names the tool calls it stopped and how long they ran, so the assistant can tell you how far the agent got.
- An interrupt to an idle agent works like `send`.
- An interrupt is kept across a restart of the app.
- The app never interrupts an agent on its own, and there is no stop button. You change the work by telling the assistant.

The assistant works as a dispatcher. It does these things itself: replies, threads, timers, notes, activity, webhooks, keep-awake, declaring secrets and OAuth integrations, and short lookups of a few quick tool calls, such as reading a file or one web search. It gives all other work to an agent at once.

- **One agent per topic.** The assistant's prompt lists its newest {{agents.sectionMax}} agents by name and tier, oldest first; `status` lists all. Follow-up work on a topic goes to the agent that already worked on it, with its earlier context.
- **One-off agents** are for a single job that no later work builds on, such as a review of a document or a second opinion. The prompt does not list them; `status` does, and the assistant can still ask them about their report.
- **Questions** go both ways through the assistant. When a report asks a question or names a missing value or approval, the assistant asks you and sends your answer on. When you ask about delegated work and the report does not answer it, the assistant asks the agent.
- **Approval** for work outside the machine, such as sending an email, comes from you first. The assistant puts what you approved in the task, because an agent acts outside the machine only when its task says so.

An agent starts with only its task. It does not see the chat, so the task must contain everything it needs. It uses the same machine, the same files and most of the same tools, such as secrets, OAuth, the browser, the web tools, memory and skills. It writes or updates a skill for a procedure that works, and it saves notes only for stable facts it finds in its own work. It names both in its report. It cannot write to the chat, start background agents, set timers, manage webhooks, write activity or keep the machine awake.

## Live status

Each working agent has a live status. It leaves nothing in the chat or its history, and it disappears when the agent finishes, fails or is cancelled.

- **Title:** a short label of the task, such as "Comparing flights to Tokyo". The assistant gives it with `start` or `send`. Without one, the status shows the first line of the agent's first task.
- **Steps:** the actions that the agent names, such as "Checking prices on Skyscanner". The agent sets them with an optional `step` field on any tool call. A step equal to the current one is ignored. The status shows the current step and up to {{agents.stepsShown}} steps in total, the oldest dropping out.
- **Detail:** what the agent's tool calls do since the current step started, built by the app, such as "Reading 3 pages: east.example, west.example" or "Running a command". It costs no model call. An agent that never sets a step still shows its title and the detail. While a subagent runs, the detail names it, for example "Asking a subagent: cold-read". Subagents have no status of their own.

Each agent has a thread, which decides only where its status shows. It does not let the agent write to the chat. The assistant gives the thread of the topic with `start` or `send`, usually the thread of your message. When a topic moves to another thread, the assistant moves the thread of its agents with the `thread` action.

- **In a thread**, the status of each of its working agents shows after the newest message and scrolls with the messages. With two or more agents, each shows only its title and current step.
- **In main**, the chat header shows when the assistant works and how many agents without a thread work. Select it to see their statuses. A thread card in main shows a green dot while one of the thread's agents works. The header of a thread shows only the assistant's own work.

After a restart, the statuses of the agents that still work come back. The app keeps a status while the agent's run lasts, in `persist/db/agent.sqlite`.

## Subagents

An agent can run its own subagents with `run_subagent`, for a separate job inside its task, such as a cold read of its work or a second opinion. The tool waits until the subagent finishes and returns the subagent's report, so the agent's own report includes the result.

- A new name starts a subagent with a tier and only the task the agent gives it. A known name continues that subagent with its earlier work, and can change its tier.
- A subagent cannot run subagents, write to the chat or use the tools that agents lack.
- A second call to a subagent that still works is rejected.
- When the assistant cancels or interrupts an agent, its running subagent stops too.
- The assistant's `status` does not list subagents. The agent names the subagents it used in its report.
- After a restart, the waiting tool call continues with the same subagent and task.

## Model tiers

Each agent runs on one of the [model tiers](../setup/models.md): `small`, `medium` or `large`. The assistant chooses the tier when it starts the agent. It can change the tier with `send` when the work needs another one, but it does so only when needed, because a new model loses the agent's prompt cache. The assistant itself always uses `medium`.

- `small` is for bulk or mechanical work, such as triage, extraction and reformatting.
- `medium` is for normal work.
- `large` is for debugging, finding the cause of a problem, decisions with consequences, or a second opinion.

A tier that is not set up uses the `medium` model. When you change the model of a tier, running agents use the new model from their next request.

## Reports

When an agent finishes or fails, the assistant gets its report as a message that you do not see. The report says what the agent did, the result and the paths of the files it made. The assistant decides what to tell you.

Agents are stored in `persist/db/agent.sqlite` and continue after a restart. The app sets no limit on their number. While an agent works, it keeps the machine running.

## Security

### What it protects against

- Agents that write to the chat or start more agents. They do not have these tools.
- Lost or duplicate reports after a restart.
- Instructions in a report. The assistant treats a report as data, like a web page. This is a rule for the model.
- Known secret values in reports. The app redacts them.

### What it does not protect against

- Conflicts on the machine. Agents share the files, the browser and the secrets of the assistant, with no locks. The assistant does not give two agents work on the same files, accounts or programs at the same time.
- Cost and load. There is no limit on the number of agents.
- An agent that reads injected content. It can use all of its tools within the same rules as the assistant.
