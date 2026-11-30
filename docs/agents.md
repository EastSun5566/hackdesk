---
description: "Let coding agents such as Claude Code or Codex search and read your HackDesk notes, open drafts, and propose edits you accept or discard."
outline: deep
---

# Work with coding agents

Coding agents on your computer, such as Claude Code or Codex, can use HackDesk while it is open. They can search and read your notes, see the note you are editing, open drafts, and propose changes. An agent never saves a note: you review each change in HackDesk and save it yourself.

Agent access is off by default.

## Turn it on

1. Open **Settings → AI → Agent access** and choose **Set Up Agent Access…**.
2. Review what programs running under your account can read. Choose which tools to install and select **Enable Agent Access**. The Skill teaches agents how to connect, and the optional `hackdesk` command gives them shorter commands. With both choices cleared, agents can still use the local API.
3. Start a new agent session and ask about your notes, for example: "Find my notes about the release plan in HackDesk and summarize them."

HackDesk puts the Skill in `~/.agents/skills` and in the supported agent folders it finds on your computer. Choose **Update Skill** after installing another supported agent. To open folders and notes from the terminal, follow the [command setup for your platform](#use-hackdesk-from-a-terminal). Agent access can stay off.

Keep HackDesk open while the agent works. On Windows and Linux, closing the last window quits HackDesk; on macOS, HackDesk keeps running in the background with no windows, but drafts and proposals need an open window.

To stop access, turn off **Let coding agents use HackDesk**. It stays off after a restart, and any installed tools remain available for next time.

## Use HackDesk from a terminal

HackDesk comes with a `hackdesk` command for your terminal and for agents. It opens folders and notes in HackDesk, and gives agents shorter commands than the API: it finds the port and token for them and turns Markdown into the JSON HackDesk expects.

**macOS and Linux:** choose **Install Command** under **Agent access** in **Settings → AI**. HackDesk links `~/.local/bin/hackdesk` to the script inside the app, so no administrator password is needed; on Linux it writes a copy that names the AppImage. If your shell can't find `hackdesk` afterwards, add `~/.local/bin` to `PATH` in your shell's startup file, for example `export PATH="$HOME/.local/bin:$PATH"` in `~/.zshrc`. On macOS, move HackDesk to your Applications folder first: an app opened straight from Downloads or from its disk image runs from a temporary place, so HackDesk won't link to it. If you move HackDesk or start a new AppImage, choose **Update Command**. **Remove Command** deletes only what HackDesk installed; it never replaces another program's `hackdesk`.

**Windows:** HackDesk does not change your `PATH` itself. Choose **Copy Folder Path** and add that folder to `Path` under your user variables in **Edit environment variables for your account** (search for it in the Start menu), then open a new terminal. The command runs in Command Prompt and PowerShell.

### Open folders and notes

| Command | What it does |
| --- | --- |
| `hackdesk` | Opens HackDesk. |
| `hackdesk .` or `hackdesk <folder>` | Opens the folder in the window in front. A folder already in **Settings → Vault** opens at once; a folder inside one opens that vault. Any other folder becomes a vault only after you confirm, because HackDesk then keeps its notes' IDs in a `.hackdesk` folder inside it. |
| `hackdesk <file>.md` | Opens the note. For a file outside your vaults, HackDesk asks to add its folder first. |
| `hackdesk open <path>` | The same, for a folder named like one of the commands below. |

On macOS you can also open a Markdown (`.md`) file from Finder's **Open With** menu, or drop a folder or `.md` file on HackDesk's Dock icon. HackDesk does not ask to be the default app for either.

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
| `hackdesk propose --base <file> [<file>]` | Proposes new text for the active tab (`--tab <id>` for another); `--base` holds the text the change started from. It waits until you accept or discard the change and prints the outcome; `--no-wait` prints an id for `hackdesk proposal <id>` instead. |

The skill HackDesk installs teaches agents these commands, and the API for when the command is not installed.

## What agents can do

| Agents can | Details |
| --- | --- |
| List workspaces | The Local Vault folders in **Settings → Vault**, by folder name, and the HackMD workspaces whose notes you opened in HackDesk. |
| Search and read notes | Search one workspace at a time, like **Search notes**. Vault notes are read from their files. HackMD notes are the offline copies HackDesk keeps of notes you opened, so they may be older than HackMD. |
| See what you are editing | The open tabs, and the active note's text with unsaved edits and your selection. |
| Open a draft | The draft opens as a new, unsaved tab, the same way as [Quick Hack](./quick-hack.md). |
| Propose a change | HackDesk shows the current text beside the agent's version. **Accept** puts the change in the editor, unsaved; **Discard** leaves the note as it was. You can undo an accepted change like typing. |

Agents cannot save, rename, move or delete notes, and they cannot reach HackMD notes you have not opened in HackDesk. To let an agent work with all of your HackMD notes, use HackMD's own MCP server or `hackmd-cli`.

HackDesk refuses a proposal when the note changed after the agent read it, and shows one proposal at a time.

## Security

- HackDesk listens only on `127.0.0.1`, on a port the system picks, and only while **Agent access** is on.
- Each time it starts, HackDesk writes a new access token to `~/.hackdesk/agent-bridge.json`, readable only by your user account, and removes the file when it stops. Programs running as your user can read that file and use HackDesk, as they can read your notes' files.
- Requests a modern browser sends from a web page are refused, even with the token. A page also cannot read the token file.
- **Reset Access** replaces the token, so agents that hold the old one are cut off.
- Note text an agent reads goes to that agent and its provider, under the terms you have with them.

Turn off **Let coding agents use HackDesk** to stop all access. **Remove Skill** deletes the skill HackDesk installed.
