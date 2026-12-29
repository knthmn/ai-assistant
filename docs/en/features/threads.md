---
title: Threads
description: How chat threads work, how messages move between main and threads, unread dots and archiving, and the assistant's default rules for moving messages. Read before you create threads or move messages.
order: 2
---

# Threads

The chat has a main thread and threads for separate topics. It is still one assistant with one context: threads only organize the messages that you see. Unlike most chat apps, messages can move between main and threads, so a topic that grew inside main can get its own thread later.

## How to use it

Main is the chat page. A thread opens next to main when the screen is wide enough to show both at full width and the browser is closed. Otherwise it replaces main. Collapsing the sidebar leaves more width for this.

The sidebar lists the open threads, unread threads first. If the sidebar does not fit, scroll it to reach the other pages. On a phone, the sidebar opens from the menu button. System Back closes the menu without leaving the page. You can collapse the sidebar to icons. Then the title of the chat opens the thread list. On a phone, the title of a thread does the same. **All threads** opens the full list, with the archived threads in a collapsed section.

- **New thread** (the plus next to "Threads") opens an empty thread. The thread exists after you send its first message. A thread without a title shows as "Unnamed thread", and the assistant gives it a title.
- **Move to thread** in the actions of a message (hover it, or press and hold it on a touch screen) moves that message to the main chat, to another open thread or to a new thread. Select the thread in the list; with ten or more open threads, you can find it by its title. Threads without a title or with the same title also show when they started. You cannot cancel a move while it runs. If it fails, the dialog stays open. Try again first checks whether the message has already moved, so it does not create a second thread. To move several messages, select them first (see [Chat](chat.md)) or ask the assistant.
- To rename a thread, select the pencil next to its title, or **Rename** in the menu of the thread. **Archive** is in the same menu. Archiving takes the thread off the list. A new message in an archived thread, from you or from the assistant, unarchives it.

Main shows a card for each thread at the place of the thread's first message, with its title, message count, last activity and an unread dot. While an [agent](agents.md) works for a thread, or its result is on its way there, a ring shows on its card, in the sidebar and in **All threads**. A thread without messages has no card. Archived threads keep their card.

Main and each thread have an unread state: they are unread when they have an assistant message that you have not seen. A thread or main counts as seen when its newest message was on screen. The unread state is stored on the server, so it is the same after a reload and on other devices. Main chat and unread threads have a dot in the sidebar. The icon of the collapsed sidebar and the menu button on a phone have a dot when main or an open thread is unread. On a phone, the back button of a thread has a dot when main is unread.

## How it works

Each user message reaches the assistant with tags for its thread and its message ID, for example `[thread main] [message 0199…]`. The assistant names the thread for every message that it sends with `add_message`. Its prompt lists the {{threads.promptMax}} open threads with the newest activity. It finds the others with `list_threads`. It creates, moves, renames and archives threads with tools.

Messages move whole. The app never splits or changes a message. A moved message keeps its time, so each thread shows its messages in time order, including messages moved in later. There is no undo: to move messages back, move them again or ask the assistant. There is no marker where messages left. The thread card in main is the only trace.

By default, the assistant:

- replies in the thread of the message that it answers, and sends messages for background inputs to main unless they belong to a thread's topic,
- moves messages and creates threads only when you ask, and can suggest a thread for a side topic,
- moves your request with the topic when you ask it to move a topic, replies in the new thread and sends no confirmation where the topic was,
- gives an untitled thread a short title after its first message.

You can change these defaults with your [instructions](instructions.md). Each move by the assistant adds an entry to [Activity](activity.md). Moves that you make do not.

Thread titles have at most {{threads.titleMaxLength}} characters. Threads cannot be deleted. Notifications open the message in the thread where it is now (see [Notifications](notifications.md)).

## Security

### What it protects against

- Lost messages. A move only changes the thread of a message, and the app keeps every message.
- Moves that you did not see. Each move by the assistant is in Activity.

### What it does not protect against

- A move that you did not want. The assistant can move messages when you or your instructions allow it. Move them back yourself or ask the assistant.
- Messages from different topics in one message. The app moves messages whole.
