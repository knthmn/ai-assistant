---
title: Instructions
description: Your standing instructions for the assistant in Behavior > Instructions, what they can change and who can edit them.
order: 6
---

# Instructions

Instructions are standing rules that you write for the assistant, for example the language of its replies or the decisions it must ask you about. The assistant reads them before every reply. Only you can change them.

## How to use it

Open Behavior > Instructions, write the instructions and select Save. For example:

- Reply in German.
- Do not send progress messages.
- Ask before you buy anything.

The text has at most {{instructions.maxLength}} characters. A change applies to the next model request. An empty text removes the instructions.

Select Discard to undo unsaved edits. If saving fails, your text stays in the editor. Select Try again. Save overwrites newer changes from other devices without warning.

## How it works

The server keeps the text in `persist/config/instructions.md` and puts it into the assistant's prompt before every model request. Agents get it too. Instructions about chat messages and reply style do not apply to an agent's report.

Instructions can change how the assistant works and how it replies. They do not change the other rules of the prompt, for example the rules for secrets.

The assistant has no tool to change the instructions, and the file is not on its machine. To change how the assistant remembers facts about you, see [Memory](memory.md).

## Security

### What it protects against

- Changes by the assistant. Only a signed-in user can change the instructions, and the file is outside the VM.

### What it does not protect against

- Instructions that ask for unsafe actions. The assistant follows them within the other rules.
- Prompt injection. Instructions do not stop web pages, files or webhook requests from trying to control the assistant.
