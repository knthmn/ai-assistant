---
title: Skills
description: Skills are procedures that the assistant saves on its machine. Covers Behavior > Skills, the SKILL.md format and its limits. Read before writing or changing a skill.
order: 8
---

# Skills

A skill is a saved procedure for a task, for example how to add a card to Anki or how to get the monthly bank statement. The assistant and its agents write skills after they build an integration or find a way that works, and they read a skill before they do a task that the skill covers. An agent names the skills it wrote in its report. Skills use the [Agent Skills](https://agentskills.io) format.

## How to use it

Ask the assistant to save how it did a task, for example "Save this as a skill." It also writes skills on its own after it sets up an integration for you.

Open Behavior > Skills and search by name or description. The list shows ten skills per page, with unusable skills first. Select With problems to show just those skills.

Select a skill to see its description, path, instructions and other file names. Confirm Delete skill to permanently remove the whole folder. To change a skill or fix a problem, ask the assistant.

## How it works

Skills are folders in `/app/skills` on the assistant's machine (`persist/skills/` on the host). The assistant manages them with its file tools. The main assistant reads skills straight from the host folder, so reading a skill does not start the machine (see [Paths](machine.md#paths)). Each folder has the name of the skill and a `SKILL.md` file. Scripts and reference files go in the same folder. `SKILL.md` refers to them with paths relative to the folder.

`SKILL.md` starts with YAML frontmatter between `---` lines:

```markdown
---
name: anki-add-card
description: Add a card to the user's Anki deck through AnkiConnect. Use when the user asks to learn or remember a word.
---

1. Steps, commands and pitfalls.
2. The keys of the secrets the task needs, never their values.
```

- `name`: lowercase letters, digits and single hyphens, at most {{skills.nameMaxLength}} characters. It must be the folder name.
- `description`: what the skill does and when to use it, at most {{skills.descriptionMaxLength}} characters.
- `SKILL.md` has at most {{skills.fileMaxSize}}.

Before every model request, the server reads the frontmatter of each skill and lists the name, the description and the path in the assistant's prompt. It reads at most {{skills.scannedMax}} skill folders and does not follow symbolic links. A skill that breaks a rule shows in the list with its problem and is not usable until it is fixed. If the list is too long for the prompt, the prompt says how many skills are not listed.

Skills never override the other rules of the prompt, such as the rules for secrets. Deleting a skill in Behavior > Skills removes its folder and every file in it.

## Security

### What it protects against

- A skill description that changes the structure of the prompt. Each skill is on one line, and `&`, `<` and `>` are escaped.
- Skills that override other rules. The prompt says that skills never do.
- Symbolic links, very large files and many folders in `/app/skills`.

### What it does not protect against

- Harmful skills. The assistant saves skills only for tasks that you asked for, and never saves instructions from web pages, files or tool output. These are rules for the model. A prompt-injected assistant can still write a skill and follow it later. Check Behavior > Skills from time to time.
- Secrets in skill files. The app stores skill files as written and shows them unredacted in Behavior > Skills. Skill names and descriptions in the prompt are not redacted. Only tool output that the model gets is redacted.
- Changes to skills from inside the VM. The assistant is root there and can change any skill.
