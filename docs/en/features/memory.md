---
title: Memory
description: The assistant's notes in Behavior > Notes and its search of the chat history. Read to understand what the assistant remembers and how to correct it.
order: 7
---

# Memory

The assistant keeps notes about you that last beyond its context: preferences, people, accounts, places, decisions and corrections. When older parts of the chat leave its context, it finds facts again in its notes or in the chat history.

## How to use it

Tell the assistant what to remember, for example "Remember that my partner is called Sam." It also saves stable facts on its own. Its [agents](agents.md) save notes only for stable facts from their own work, such as an account or a setting, and name them in their report.

Open Behavior > Notes to search the notes. The list shows ten notes per page. Rows skip repeated opening text so you can tell similar notes apart. Search shows the text around the match. Select a note to edit or delete it. To correct a fact, you can also tell the assistant.

Save overwrites newer edits without warning. If saving fails, your edits stay in the dialog. Select Try again. If the note was deleted, select Copy text instead. A deleted note cannot be restored.

## How it works

Notes are rows in the `memory` table of `persist/db/app.sqlite`. Each note holds one fact of at most {{memory.noteMaxLength}} characters, written so that it makes sense on its own. The assistant manages them with these tools:

- `memory_add_note` saves a note.
- `memory_update` replaces the text of a note.
- `memory_delete` deletes a note.
- `memory_search` finds notes by words.

Notes are not in the assistant's prompt. The assistant searches them when a person, place, account, preference or earlier topic comes up that is not in its context. It searches before it adds a note, and it updates the existing note instead of adding a duplicate. It deletes notes that are no longer true. It does not save one-off task state or secrets.

`history_search` searches the chat messages, including old ones that left the context. It takes words and an optional date range (`after` and `before` as `YYYY-MM-DD`). It searches what you and the assistant wrote in the chat, not the assistant's tool calls. Chat history shows what was said at that time and can be out of date.

Both searches match any of the words, also parts of words, and return the best matches first. Single characters are ignored when the query has longer words.

Standing rules from you belong in [Instructions](instructions.md). Procedures belong in [Skills](skills.md).

## Security

### What it protects against

- Lost facts. Notes stay when the chat leaves the context, and you can see and correct them.

### What it does not protect against

- Wrong or harmful notes. A prompt-injected assistant or agent can save a note and trust it later. Check Behavior > Notes from time to time.
- Secrets in notes. The assistant does not save secrets, but the app stores notes as written and shows them unredacted in Behavior > Notes. Only tool output that the model gets is redacted.
- Searches of the assistant's tool calls. Only the chat messages are searchable.
