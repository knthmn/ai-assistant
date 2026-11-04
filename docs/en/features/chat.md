---
title: Chat
description: How the chat with the assistant works, how the assistant replies, message levels, read receipts and the working status. Read to understand how the assistant's messages reach the user.
order: 1
---

# Chat

The chat is one continuous conversation with the assistant. There is no new conversation and no reset. Messages can be organized into [threads](threads.md), but it is still one assistant with one context. Older parts of the chat leave the assistant's context over time. The assistant keeps what must last in its [notes](memory.md) and [skills](skills.md), and it can search the chat history.

## How to use it

Open the Chat page and write a message. You can attach files (see [Files in the chat](files.md)). You can send a new message while the assistant works. The assistant answers it, then continues its work. Each thread has its own draft. An unsent draft stays on the device, also after a reload, until it is sent or you sign out.

A user message gets a small tick in a circle when the assistant has read it, that is, when the message is in the assistant's context. The chat header shows when the assistant works and how many [subagents](subagents.md) work, also for work that a timer, a webhook or a subagent started.

## How it works

The assistant is a [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable) agent. It replies with the `add_message` tool. Text that the assistant writes without `add_message` does not reach the chat. The assistant can send several messages in one run. It can also finish a run without a message, for example after background work that you do not need to hear about.

If a run ends without a reply to your newest message, the app reminds the assistant once. The assistant then decides whether to reply.

The assistant writes its messages in Markdown with GitHub extensions, such as tables and task lists. Two more things show in its messages:

- Math, written in KaTeX syntax between `$$` and `$$`. Math inside a sentence stays inline, and math on its own lines shows as a block. A single `$` is plain text, so prices such as $5 show as written.
- Images in the text. The assistant attaches an image and refers to it by its file name, for example `![Route map](map.png)`. The image shows at that place and not again below the message. Only PNG, JPEG, GIF and WebP images can show in the text. If a reference does not match an attached image, or points to a URL, the message is not sent and the assistant can correct it. The file name is the last part of the attached path; the server changes control characters to `_` and shortens very long names. If two attached files have the same name, the reference shows the first one.

Your own messages show as plain text.

Each message has a level:

- `attention`: time-sensitive information, or a decision or blocker that needs you now.
- `normal`: information that you can read later.

The chat shows both levels the same way. Only [notifications](notifications.md) differ.

Each user message reaches the assistant with its local time in the time zone of the server (see [Configuration and data](../setup/configuration.md#time-zone)). When you wait for work of about two minutes or more, the assistant first sends one short message that says what it does.

The app keeps two records. The chat messages are in `persist/db/app.sqlite`: this is what you see. The assistant's transcript, with its tool calls and its context, is in `persist/db/agent.sqlite`. The assistant searches the chat messages with `history_search` (see [Memory](memory.md)).

Background inputs, such as a [timer](timers.md), a [webhook](webhooks.md) request or a [subagent](subagents.md) report, do not show in the chat. The assistant decides whether to tell you about them. Its record of background work is [Activity](activity.md).

## Security

### What it protects against

- Raw model output in the chat. Only `add_message` writes to the chat.
- Duplicate messages after a restart. Each message and each `add_message` call is stored once.
- A loop of reply reminders. The app reminds the assistant only once per run.

### What it does not protect against

- A run that ends without a reply or an Activity entry. The app does not make one up.
- A second reply after a crash at the exact moment the reminder starts. This is rare.
- Unread attention messages. The app does not ask you to confirm them.
