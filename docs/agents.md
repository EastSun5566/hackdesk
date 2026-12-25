---
description: "Let coding agents such as Claude Code or Codex search and read your HackDesk notes, open drafts, and propose edits you accept or discard."
outline: deep
---

# Work with coding agents

Agent access is off by default. Turn it on to let local coding agents read notes, open drafts, and propose edits while HackDesk runs. You review proposals and save changes.

## Turn it on

1. Open **Settings → AI → Agent access** and choose **Set Up Agent Access…**.
2. Review the access summary, select any tools you want, and choose **Enable Agent Access**.
3. Start a new agent session. For example, ask it to find and summarize your release notes in HackDesk.

Both tools are optional. The skill teaches the agent to connect through the local API or the `hackdesk` command. HackDesk installs the skill in `~/.agents/skills` and in the supported agent folders it finds. Choose **Update Skill** after installing another supported agent.

Keep a HackDesk window open for drafts and proposals. On macOS, agents can still read notes while HackDesk runs without a window.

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

These need HackDesk open with agent access on. Each prints JSON or Markdown, and an error prints HackDesk's message and exits with status 1.

| Command | What it does |
| --- | --- |
| `hackdesk status` | HackDesk's version and agent API version. |
| `hackdesk workspaces` | The workspaces agents can read. |
| `hackdesk search <text>` | Searches the active workspace; `--workspace <id>` picks another, `--limit <n>` caps the results. |
| `hackdesk read <note id>` | Prints the note's Markdown; `--json` prints every field. |
| `hackdesk editor` | The open tabs; `--content` prints the active tab's text, unsaved edits included. |
| `hackdesk draft [<file>]` | Opens a new, unsaved draft with the file's text, or the text piped in. |
| `hackdesk commands` | The commands of [your plugins](./plugins.md), and what each takes. |
| `hackdesk run <command id>` | Runs one and prints what it gives. Give an argument as `--<name> <value>`. |
| `hackdesk plugin new\|check\|apply <id>` | Makes, checks and runs [a plugin](./plugin-api.md#the-loop). `apply` waits for you to allow the plugin the first time. `logs` prints what went wrong while it ran, and `rollback` returns to the version before. `list`, `on`, `off`, `remove` and `docs` manage plugins and print the guide. |
| `hackdesk propose --base <file> [<file>]` | Proposes new text for the active tab (`--tab <id>` for another); `--base` holds the text the change started from. It waits until you accept or discard the change and prints the outcome; `--no-wait` prints an id for `hackdesk proposal <id>` instead. |

## What agents can do

| Agents can | Details |
| --- | --- |
| List workspaces | The Local Vault folders in **Settings → Vault**, by folder name, and the HackMD workspaces whose notes you opened in HackDesk. |
| Search and read notes | Search one workspace at a time, like **Search notes**. Vault notes are read from their files. HackMD notes are the offline copies HackDesk keeps of notes you opened, so they may be older than HackMD. |
| See what you are editing | The open tabs, and the active note's text with unsaved edits and your selection. |
| Open a draft | The draft opens as a new, unsaved tab, the same way as [Quick Hack](./quick-hack.md). |
| Propose a change | HackDesk shows the current text beside the agent's version. **Accept** puts the change in the editor, unsaved; **Discard** leaves the note as it was. You can undo an accepted change like typing. |
| Run your plugins' commands | Only commands of plugins that are on. These can do what the plugin can, such as change a note. |

Except through your plugins, agents cannot save, rename, move or delete notes, and they cannot reach HackMD notes you have not opened in HackDesk. To let an agent work with all of your HackMD notes, use HackMD's own MCP server or `hackmd-cli`.

HackDesk refuses a proposal when the note changed after the agent read it, and shows one proposal at a time.

## Security

- HackDesk listens only on `127.0.0.1`, on a port the system picks, and only while **Agent access** is on.
- Each time it starts, HackDesk writes a new access token to `~/.hackdesk/agent-bridge.json`, readable only by your user account, and removes the file when it stops. Programs running as your user can read that file and use HackDesk, as they can read your notes' files.
- Requests a modern browser sends from a web page are refused, even with the token. A page also cannot read the token file.
- **Reset Access** replaces the token, so agents that hold the old one are cut off.
- Note text an agent reads goes to that agent and its provider, under the terms you have with them.

**Remove Skill** removes the instructions HackDesk installed.
