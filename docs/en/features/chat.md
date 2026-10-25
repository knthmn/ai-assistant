---
title: Chat
description: How the chat with the assistant works, message levels and files. Read to understand how the assistant's messages reach the user.
order: 1
---

# Chat

The chat is one continuous thread with the assistant. There is no new conversation and no reset. Older parts of the thread leave the assistant's context over time; it keeps what must last in its notes and skills, and it can search the chat history.

The assistant is a [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable) agent. It replies with the `add_message` tool. Text that the assistant writes without `add_message` does not reach the chat. The assistant can send several messages in one run, and it can also finish a run without a message, for example after background work that the user does not need to hear about.

Each message has a level:

- `attention`: time-sensitive information, or a decision or blocker that needs the user now.
- `normal`: information the user can read later.

The chat shows both levels the same way; only [notifications](notifications.md) differ.

Each user message reaches the assistant with its local time. The chat shows Read on the newest user message that the assistant has seen, and Sent on newer ones.

You can attach files to a message. The assistant sees them read-only on its machine, in `/uploads`. It can attach files from its machine to its own messages.
