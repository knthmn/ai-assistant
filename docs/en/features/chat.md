---
title: Chat
description: How the chat with the assistant works, how the assistant replies and edits its messages, replies to earlier messages, message actions and selection, search in the chat, message levels, read receipts, link previews and the working status. Read to understand how the assistant's messages reach the user.
order: 1
---

# Chat

The chat is one continuous conversation with the assistant. There is no new conversation and no reset. Messages can be organized into [threads](threads.md), but it is still one assistant with one context. Older parts of the chat leave the assistant's context over time. The assistant keeps what must last in its [notes](memory.md) and [skills](skills.md), and it can search the chat history.

## How to use it

Open the Chat page and write a message. You can attach [files](files.md) and send another message while the assistant works. The assistant answers it, then continues its work. You can keep writing while messages load or if they fail to load. Select Try again if loading fails. You can send once the messages load.

Each chat keeps its own draft. Unsent text stays on the device across reloads until you send it or sign out. Reloading clears unsent files, reply targets and failed messages, even ones you are editing.

If sending fails, the message stays in the chat with a reason until you reload:

- Retry sends the same message without creating a second copy.
- Edit returns the text, files and reply to the message box. The app first checks delivery. If the message arrived, it stays sent and no copy opens. If the check fails, the message stays in the chat. Reconnect and try Edit again. If the message you replied to is gone, the draft opens without the reply.
- If the original arrives while you edit, the chat shows it as sent. Your changes stay in the draft until you send them as a new message or clear them.
- Edit keeps any draft already in the box. Use Swap to switch between the two drafts. Restore brings back the other draft when the box is empty.
- Discard removes the failed message. Select Undo in its place before you reload or send another message in that chat.
- If a thread no longer exists, Copy text copies only the text. Move to Main chat moves the text and files into a draft without the reply. It does not send the message.

A message with a web link shows a preview card below the text, with the image, the title, the site and the domain of the first link that has a preview. The card shows up when the server has loaded the page, usually after a few seconds. Links without a preview show only as links.

The chat shows a date above the first message of each day: "Today", "Yesterday", the weekday for the last week, and otherwise the date, in the time zone of your device. The date of the day on screen stays at the top while you scroll. When you open main or a thread that has unread messages (see [Threads](threads.md)), a "New messages" line shows before the first assistant message that you had not seen. The line stays until you close the thread or send a message. When you scroll up more than one screen from the newest message, a "Jump to latest" button shows, with the number of messages that arrived since you scrolled away. If the "New messages" line is still below the screen, the button first goes to that line, and the next tap goes to the newest message.

Each message has actions. The time shows below each message. With a mouse, a toolbar shows beside the time when you hover over the message: Reply, Copy, Move to thread, and More with Select and Info. The toolbar also shows when you move the keyboard focus into the message with Tab. Then the Left and Right arrow keys move between its buttons, and Up and Down move to the toolbar of the previous or next message. On a touch screen, press and hold the message to open a menu with all the actions. Copy copies the text of the message. Info starts with the beginning of the message and shows when it was sent and, if the assistant edited it, when it did. For your message, Info also shows when the assistant read it. Info always shows the level, the chat and the ID of the message, and its files if it has any.

Select starts selection mode. The header then shows the number of selected messages, and a tap on a message, or its checkbox, selects it or clears it. The header actions are:

- Copy messages: copies the selected messages in chat order. Each one starts with a line with the sender and the time.
- Move to thread: moves all selected messages at once.
- Share messages: shares the same text with another app. It shows only when the device can share text.
- Cancel selection.

Esc, the Android back button and the browser back button also end selection mode. Clearing the last selected message ends it too.

To reply to a message, select Reply. On a touch screen you can also swipe the message to the right. A swipe that starts at the left edge of the screen is the Android back gesture, not a reply. The composer then shows the start of the message above the text field. To cancel, select Cancel reply or press Esc in the text field. The sent message shows a quote of the original above its text. Select the quote to go to the original, also in another thread. The assistant gets the ID of the original and the start of its text with your message, and it can quote a message in its own reply.

To search the messages of main or of a thread, select Search in its header. In a thread on a phone, it is in the menu of the thread. A search bar replaces the header. The search covers only the messages of that pane, and it finds them the same way as the assistant's `history_search`: a message matches when it contains any of the words, in upper or lower case. Words of one or two characters ignore case only for the Latin letters A to Z. Single characters are ignored when the search also has longer words. The field shows the current match and the number of matches, for example "3 of 17", counted from the newest match. Enter or Older match goes to the next older match, and Shift+Enter or Newer match goes to the next newer one. After the oldest match, the search starts again at the newest. The chat loads older messages when a match is not loaded yet. The matches in the loaded messages are marked in yellow, and the current match in orange. If you move a match to another thread during the search, the search keeps its place in the matches. Words in code and math are not marked. The bar steps through at most the {{chat.searchLimit}} newest matches. A line below the bar tells when the search runs, finds nothing or fails, when the chat is empty, and when older messages still load. After a failure, select Try again.

Esc, Close search, the Android back button and the browser back button close the search. The chat then returns to the place where you were reading. If the last match is out of view there, select Back to match to go to it again. If you sent a message during the search, the chat stays at the newest message.

A user message gets a small tick in a circle when the assistant has read it, that is, when the message is in the assistant's context. "Assistant is working…" shows in each chat with a message that the assistant handles, or that waits for it. With each reply, the assistant says whether it continues to work for that chat: the line stays after a partial answer, and goes away after the last reply there or when the assistant finishes its turn. Main and each thread also show the [agents](agents.md) that work on requests made there (see [Live status](agents.md#live-status)). While an agent shows, the line is hidden, unless you sent a message after the agent started.

If the connection to the server is lost, "Not connected" shows below the messages, also in a chat where nothing works, with the time of the last update and **Try again**. It replaces any status there. The app also keeps trying by itself.

## How it works

The assistant is a [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable) agent. It replies with the `add_message` tool. Text that the assistant writes without `add_message` does not reach the chat. The assistant can send several messages in one run. It can also finish a run without a message, for example after background work that you do not need to hear about.

If a run ends without a reply to your newest message, the app reminds the assistant once. The assistant then decides whether to reply.

The assistant writes its messages in Markdown with GitHub extensions, such as tables and task lists. A table, a code block or a formula that is wider than the message scrolls sideways and fades at the edge where it continues. Two more things show in its messages:

- Math, written in KaTeX syntax between `$$` and `$$`. Math inside a sentence stays inline, and math on its own lines shows as a block. A single `$` is plain text, so prices such as $5 show as written.
- Images in the text. The assistant attaches an image and refers to it by its file name, for example `![Route map](map.png)`. The image shows at that place and not again below the message. Only PNG, JPEG, GIF and WebP images can show in the text. If a reference does not match an attached image, or points to a URL, the message is not sent and the assistant can correct it. The file name is the last part of the attached path; the server changes control characters to `_` and shortens very long names. If two attached files have the same name, the reference shows the first one.

Your own messages show as plain text.

The assistant can correct the text of its own message with `edit_message` for {{chat.editWindow}} after it sent the message. The edit replaces the whole text with the same rules as a new message. The files, the level and the thread of the message stay the same. The message then shows "Edited" next to its time. To see when the assistant edited the message, hover over the tag with a mouse, or open Info (on a touch screen, press and hold the message). An edit sends no notification and does not change what is read. The links of the message and their previews follow the new text, and search finds the new text. The app does not keep the earlier text. After {{chat.editWindow}}, the assistant sends a new message instead. You cannot edit your own messages once they are sent.

Each message has a level:

- `attention`: time-sensitive information, or a decision or blocker that needs you now.
- `normal`: information that you can read later.

The chat shows both levels the same way. Only [notifications](notifications.md) differ.

Each user message reaches the assistant with its local time in the time zone of the server (see [Configuration and data](../setup/configuration.md#time-zone)). A reply also has a `[reply to <id>]` tag, and the next line is `> ` with the start of the original on one line, at most {{chat.quoteMaxLength}} characters, or `[file] <name>` when the original has no text. The assistant can set `replyTo` in `add_message` to the ID of any chat message, from a `[message <id>]` tag or an earlier `add_message` result. With an unknown ID, the message is not sent. Each `add_message` call says with `status` whether the assistant is `done` in that chat or still `working`. By default, the assistant does not announce its work, because the chat shows it. It sends partial results, questions and blockers.

The app keeps two records. The chat messages are in `persist/db/app.sqlite`: this is what you see. The assistant's transcript, with its tool calls and its context, is in `persist/db/agent.sqlite`. The assistant searches the chat messages with `history_search` (see [Memory](memory.md)).

### Link previews

The server loads the previews, not your device. After a message is stored, a background queue loads each new `http` or `https` link of you and the assistant, two at a time. A failed load does not change the message. Links in messages from before this feature get a preview when the chat or the Links tab first shows them.

For each link, the server:

1. Skips the link without a request when it points to the app itself, has a user name or password in the URL, uses a port other than the default, or looks like a one-time link: a path part or query key such as `unsubscribe`, `verify`, `confirm`, `magic`, `token`, `reset`, `login`, `auth`, `invite`, `approve`, `accept`, `cancel`, `delete`, `redeem`, `claim` or `callback`, a query key `code`, `sig` or `signature`, or a query value of 32 or more random-looking characters. Loading such a link could use it up or start its action.
2. Loads the page with a `User-Agent` that names the app. It follows at most 5 redirects and applies the rules of step 1 to each one, reads at most the first {{linkPreviews.htmlMax}} of a `text/html` page, and stops after {{linkPreviews.timeout}} for the page and its image together.
3. Reads `og:title`, `og:description`, `og:site_name` and `og:image` from the page head, with `twitter:image` and `<title>` as fallbacks.
4. Loads the image with the same address checks, at most {{linkPreviews.imageMax}}. Only files whose first bytes are a PNG, JPEG, GIF, WebP or AVIF image are decoded, at most {{linkPreviews.imageMaxPixels}} pixels. The server stores the image again as WebP of at most {{linkPreviews.imageWidth}} wide in `local/link-previews/<previewId>.webp`. The app does not delete these files.

The app stores one preview per URL in the `link_preview` table, so the same link loads once. A failed load is tried once more when the chat shows the link again after {{linkPreviews.retryAfter}}. A preview that loaded is not loaded again. Signed-in users get the images from `/api/link-previews/<previewId>/image`. To turn previews off, set `linkPreviews.enabled` to `false` in [config.json](../setup/configuration.md#configjson).

Background inputs, such as a [timer](timers.md), a [webhook](webhooks.md) request or an [agent](agents.md) report, do not show in the chat. The assistant decides whether to tell you about them. Its record of background work is [Activity](activity.md).

## Security

### What it protects against

- Raw model output in the chat. Only `add_message` writes to the chat.
- Duplicate messages after a restart. Each message and each `add_message` call is stored once.
- Late or foreign edits. The server checks the edit window and that the message is from the assistant. Setting the same text again changes nothing, so a repeated `edit_message` call after a restart is safe.
- A loop of reply reminders. The app reminds the assistant only once per run.
- Link previews that reach the server's own network. The server loads only public addresses: it checks the address after the DNS lookup and connects to that address, and it checks each redirect again.
- Third-party images in the browser. Your device loads preview images only from the app, so sites do not see its IP address, and the server decodes and stores each image again before it serves it.
- Most links with side effects. The server does not load links that look like one-time links (see above).

### What it does not protect against

- A run that ends without a reply or an Activity entry. The app does not make one up.
- A second reply after a crash at the exact moment the reminder starts. This is rare.
- Unread attention messages. The app does not ask you to confirm them.
- A site that sees the server load it. Link previews come from the server's IP address, the same address that the assistant browses from. A one-time link that does not match the rules above can still be loaded. Turn previews off if that matters to you.
