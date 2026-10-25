---
title: Subagents
description: How the assistant hands long work to subagents so that it stays free to answer the user.
order: 4
---

# Subagents

The assistant can hand long work to subagents with the `subagent` tool and keep answering in the chat. While the assistant runs a tool, it cannot read or answer new messages, so subagents keep it responsive.

A subagent starts with only its task. It uses the same model, the same machine and the same tools, but it cannot write to the chat or start subagents. Its report goes to the assistant as a message that the user does not see, and the assistant decides what to tell the user.

The assistant can list subagents, send them new instructions, resume them, and cancel their current work, which stops their running commands. Subagents are stored in `persist/db/agent.sqlite` and continue after a restart. The app sets no limit on their number, and the chat does not show them.
