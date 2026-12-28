---
description: "Let coding agents such as Claude Code or Codex see what you have open in HackDesk, find, read and edit your notes, and run commands."
outline: deep
---

# Work with coding agents

Agent access is off by default. Turn it on to let local coding agents see what you have open, read and edit notes, and run commands while HackDesk runs. Agents save only if you let them, and HackDesk asks you before they delete anything.

## Turn it on

1. Open **Settings → AI → Agent access** and choose **Set Up Agent Access…**.
2. Review the access summary, select any tools you want, and choose **Enable Agent Access**.
3. Start a new agent session. For example, select a paragraph in HackDesk and ask what it leaves out, or ask the agent to find your release notes and show them to you.

Agents use HackDesk through the `hackdesk` command, and the skill tells them when to. HackDesk installs the skill in `~/.agents/skills` and in the supported agent folders it finds. Choose **Update Skill** after installing another supported agent.

On macOS, agents can still find and read notes while HackDesk runs without a window.

Two more switches appear while access is on. Both are off at first:

- **Let agents save**: agents can also save, rename, move and duplicate notes, and make and rename folders.
- **Let agents use HackMD notes you haven’t opened**: agents can find and read all notes of your HackMD workspaces. HackDesk searches these by title only.

With **Tell Claude Code and Codex what you’re looking at**, those agents get the name and URI of the active note and up to 2,000 characters of your selection with each message, so you can write “make this shorter” without saying what. It is off at first, as this goes to the agent’s provider every time, whichever folder the agent works in. HackDesk adds a hook to `~/.claude/settings.json` and `~/.codex/hooks.json`, where it finds those agents, and leaves your own hooks alone. In Codex, allow the hook with `/hooks`. On macOS and Linux, install the `hackdesk` command first.

Turn off **Let coding agents use HackDesk** to stop access. HackDesk remembers your choice after restart.

## Use HackDesk from a terminal

Use `hackdesk .` to open the current folder. Opening folders and notes from a terminal works with Agent access off.

On macOS, move HackDesk to Applications first. On macOS or Linux, open **Settings → AI → Agent access** and choose **Install Command**. If your shell cannot find `hackdesk`, add `~/.local/bin` to `PATH`. For example, add `export PATH="$HOME/.local/bin:$PATH"` to `~/.zshrc`. Choose **Update Command** if you move the app or switch to a new AppImage.

On Windows, choose **Copy Folder Path** in the same settings. In **Edit environment variables for your account**, add that folder to your user `Path`, then open a new Command Prompt or PowerShell window.

### Open folders and notes

| Command | What it does |
| --- | --- |
| `hackdesk` | Opens HackDesk. |
| `hackdesk .` or `hackdesk <folder>` | Opens the folder or its vault. Confirm before adding a new vault. HackDesk stores note IDs in a `.hackdesk` folder inside it. |
| `hackdesk <file>.md` | Opens the note. For a file outside your vaults, HackDesk asks to add its folder first. |
| `hackdesk open <path>` | Opens a path even if its name matches a command. |
| `hackdesk --safe-mode` | Starts HackDesk [without your plugins](./plugins.md#start-without-plugins), if it is not open yet. |

On macOS, open a Markdown file through Finder’s **Open With** menu, or drop it on the HackDesk Dock icon. You can also drop a folder on the icon.

### Commands for agents

These need HackDesk open with agent access on. You can run them yourself, too. `hackdesk help` prints the guide that agents read.

| Command | What it does |
| --- | --- |
| `hackdesk state` | The active note, your selection, the open tabs and the workspaces, as JSON. |
| `hackdesk search <text>` | Finds notes by their text. `--workspace <id>` searches one workspace, `--limit <n>` changes how many it gives. |
| `hackdesk list` | Every note. It takes the same options. |
| `hackdesk read [<uri>]` | A note's Markdown, or the active one's, unsaved edits included. `--json` adds its title and version. |
| `hackdesk edit [<uri>] --old <text> --new <text>` | Replaces a piece of a note's text, or of the active one's. `--old` has to be in the note exactly once. With `--review`, HackDesk shows you the change first. |
| `hackdesk write <uri> --version <v>` | Replaces all of a note's text with standard input. `read --json` gives the version, and `write` fails if the note changed since. It takes `--review` too. |
| `hackdesk new [--title <text>]` | Makes a note, not saved yet, with the text on standard input. Prints its URI. |
| `hackdesk commands [<text>]` | What HackDesk and [your plugins](./plugins.md) can do, or only what matches the text. |
| `hackdesk run <id> [--note <uri>]` | Runs one of those. Give an argument as `--<name> <value>`, and a folder by its path, as `--folder Plans/2026`. |
| `hackdesk answer <id>` | Waits for your answer to a question that a command asked. |
| `hackdesk watch` | Follows the window until you stop it: what `state` says of it as one line of JSON, then a line with only what changed, at most once a second. |
| `hackdesk plugin new\|check\|apply <id>` | Makes, checks and runs [a plugin](./plugin-api.md#the-loop). `apply` asks you to allow the plugin the first time. `logs` prints what went wrong while it ran, and `rollback` returns to the version before. `list`, `on`, `off`, `remove` and `docs` manage plugins and print the guide. |

A note is named by its URI, which `state`, `search` and `list` give. This shows a note at its tenth line:

```sh
hackdesk run open-note --note "vault://6f1c/Plans/Q3.md" --line 10
```

This makes a new note from a file:

```sh
hackdesk new --title "Release notes" < notes.md
```

An error goes to standard error. The exit status is 1 when something could not be done, 2 when the command was not used in the right way, and 3 when you have yet to answer a question.

## What agents can do

| Agents can | Details |
| --- | --- |
| See what you see | The active note with its unsaved edits, your selection, and the open tabs. |
| Find and read notes | Every note in the Local Vault folders in **Settings → Vault**, and the HackMD notes you opened in HackDesk, or all of them if you turn that on. HackDesk gives its copy of a HackMD note, which may be older than HackMD. |
| Edit those notes, and make new ones | You see each edit in HackDesk, and it stays unsaved until you save it. |
| Change what is on your screen | Show a note, split a pane, switch the workspace, turn on Hack Mode, and more. |
| Run commands of your plugins | Only of plugins that are on. |

`hackdesk commands` says what each command does at most. Those marked `read` and `view` change no note, and an `edit` stays unsaved. Those marked `save` run only while **Let agents save** is on. Those marked `confirm`, such as deleting a note, changing who can read it or copying to the clipboard, ask you first. Closing a tab asks only if that would lose unsaved text.

## Answer an agent's question

HackDesk asks in every window, and the agent waits. Your answer counts even if the agent's command stopped waiting: the agent then uses `hackdesk answer`. HackDesk asks one thing at a time. A question closes on its own after an hour, or when the note changed so that it no longer fits.

## Review an agent's edits

The tab of a note that an agent edited shows a robot icon. If the note was not open, it opens in a tab in the background. Choose the icon to:

- **View Changes**: compare the note with how it was before.
- **Undo Changes**: take back everything agents changed since you last saved. What you typed stays, and so does text of the agent that you changed yourself.
- **Keep Changes**: remove the icon. The note stays unsaved until you save it.

In a note that is open, Undo also takes back an agent's edits, one at a time.

At most 10 notes that you did not open can wait with an agent's edits. After that, agents can't edit another one until you save, undo or keep some.

## Security

- HackDesk listens only on `127.0.0.1`, on a port the system picks, and only while **Agent access** is on.
- Each time it starts, HackDesk writes a new access token to `~/.hackdesk/agent-bridge.json`, readable only by your user account, and removes the file when it stops. Programs running as your user can read that file and use HackDesk, as they can read your notes' files.
- Requests a modern browser sends from a web page are refused, even with the token. A page also cannot read the token file.
- **Reset Access** replaces the token, so agents that hold the old one are cut off.
- Note text an agent reads goes to that agent and its provider, under the terms you have with them.

**Remove Skill** removes the instructions HackDesk installed. Turning off **Tell Claude Code and Codex what you’re looking at** removes its hooks.
