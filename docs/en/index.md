---
title: AI Assistant
description: What the assistant is and how this documentation is organized. Read first.
order: 0
---

# AI Assistant

AI Assistant is a self-hosted personal assistant. You talk with it in one continuous chat that never resets, like a chat with a person. The assistant works on its own Linux machine. It can use a real browser, search the web, keep notes and skills, set timers, watch your mail and react to webhooks.

This documentation is for the people who run and use the app, and also for the assistant itself. The assistant reads it in `/app/docs` on its machine to understand its environment, its tools and their limits. The pages call it "the assistant" and call the reader "you".

Each feature page has the same sections: what the feature does, How to use it, How it works, and Security.

## Pages

- [Security model](security.md): the trust model and the boundaries of the app.
- Setup: [Install with Docker](setup/install.md), [Configuration and data](setup/configuration.md), [Sign-in with passkeys](setup/authentication.md), [Model providers](setup/models.md), [Android app](setup/android-app.md).
- Communication: [Chat](features/chat.md), [Threads](features/threads.md), [Files in the chat](features/files.md), [Notifications](features/notifications.md), [Activity](features/activity.md).
- Behavior: [Instructions](features/instructions.md), [Memory](features/memory.md), [Skills](features/skills.md).
- Work: [Agents](features/agents.md), [Timers](features/timers.md), [The assistant's machine](features/machine.md), [Keep the machine awake](features/keep-awake.md), [Browser](features/browser.md), [Web search and page reading](features/web.md).
- Integrations: [Google connections](features/connections.md), [Watches](features/watches.md), [Secrets](features/secrets.md), [OAuth accounts](features/oauth.md), [Webhooks](features/webhooks.md).
