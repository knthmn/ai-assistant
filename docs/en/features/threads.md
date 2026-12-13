---
title: Threads
description: How chat threads work, how messages move between main and threads, move suggestions, unread dots and archiving, and the assistant's default rules for moving and suggesting. Read before you create threads, move messages or suggest a move.
order: 2
---

# Threads

The chat has a main thread and threads for separate topics. It is still one assistant with one context: threads only organize the messages that you see. Unlike most chat apps, messages can move between main and threads, so a topic that grew inside main can get its own thread later.

## How to use it

Main is the chat page. A thread opens next to main when the screen is wide enough to show both at full width. On narrower screens it replaces main. The threads button at the top of the chat opens the thread list in the same place. It shows the open threads with the newest activity first, and the archived threads in a collapsed section.

- **New thread** (the plus in the thread list) opens an empty thread. The thread exists after you send its first message. A thread without a title shows as "Unnamed thread", and the assistant gives it a title.
- **Move to thread** in the actions of a message (hover it, or press and hold it on a touch screen) moves that message to Main, to another thread or to a new thread. To move several messages, select them first (see [Chat](chat.md)) or ask the assistant.
- To rename a thread, select the pencil next to its title. **Archive** is in the menu of a thread. Archiving takes the thread off the list. A new message in an archived thread, from you or from the assistant, unarchives it.

## Move suggestions

The assistant can suggest moving messages to a new thread or another thread. The suggestion shows as a banner above the composer of the thread that holds the messages, with the target and two buttons:

- **Move** moves the messages at once, the same way as a manual move. It works while the assistant is busy and does not wait for it.
- **Dismiss** removes the banner and moves nothing.

**Show messages** in the banner marks the suggested messages in the list and scrolls to the first one. The banner is not a chat message, so it leaves nothing in the chat history. Each thread has at most one suggestion; a new one replaces the old one. The suggestion is stored on the server, so every device shows the same banner. The banner goes away when you select Move or Dismiss, when the assistant withdraws the suggestion, or when you move one of its messages by hand.

The assistant gets a notice when you accept or dismiss the suggestion or move a suggested message by hand. It does not send a chat message about these actions. After Move, the topic continues in the new thread, and the assistant moves the [live status](agents.md#live-status) of its agents for the topic there.

Main shows a card for each thread at the place of the thread's first message, with its title, message count, last activity and an unread dot. A thread without messages has no card. Archived threads keep their card.

Main and each thread have an unread state: they are unread when they have an assistant message that you have not seen. A thread or main counts as seen when its newest message was on screen. The unread state is stored on the server, so it is the same after a reload and on other devices. Unread threads have a dot in the thread list and on the Threads button. On small screens, the back button of a thread has a dot when main is unread. On other pages, the Chat item of the menu has a dot when main or an open thread is unread.

## How it works

Each user message reaches the assistant with tags for its thread and its message ID, for example `[thread main] [message 0199…]`. The assistant names the thread for every message that it sends with `add_message`. Its prompt lists the {{threads.promptMax}} open threads with the newest activity. It finds the others with `list_threads`. It creates, moves, renames and archives threads with tools, and suggests or withdraws moves with `suggest_move` and `withdraw_move_suggestion`.

Messages move whole. The app never splits or changes a message. A moved message keeps its time, so each thread shows its messages in time order, including messages moved in later. There is no undo: to move messages back, move them again or ask the assistant. There is no marker where messages left. The thread card in main is the only trace.

By default, the assistant:

- replies in the thread of the message that it answers, and sends messages for background inputs to main unless they belong to a thread's topic,
- moves messages and creates threads only when you ask,
- suggests a thread when a topic in main will likely take several turns, such as a trip to plan, but not for a single question or a quick task,
- withdraws a suggestion when it no longer fits, and after you dismiss one, does not suggest that topic again unless you ask,
- moves your request with the topic when you ask it to move a topic, replies in the new thread and sends no confirmation where the topic was,
- gives an untitled thread a short title after its first message,
- moves the [live status](agents.md#live-status) of a topic's agents with the topic.

You can change these defaults with your [instructions](instructions.md). Each move by the assistant adds an entry to [Activity](activity.md). Moves that you make do not.

Thread titles have at most {{threads.titleMaxLength}} characters. Threads cannot be deleted. Notifications open the message in the thread where it is now (see [Notifications](notifications.md)).

## Security

### What it protects against

- Lost messages. A move only changes the thread of a message, and the app keeps every message.
- Moves that you did not see. Each move by the assistant is in Activity.

### What it does not protect against

- A move that you did not want. The assistant can move messages when you or your instructions allow it. Move them back yourself or ask the assistant.
- Messages from different topics in one message. The app moves messages whole.
