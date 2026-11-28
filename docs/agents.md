---
description: "Let coding agents such as Claude Code or Codex search and read your HackDesk notes, open drafts, and propose edits you accept or discard."
outline: deep
---

# Work with coding agents

Coding agents on your computer, such as Claude Code or Codex, can use HackDesk while it is open. They can search and read your notes, see the note you are editing, open drafts, and propose changes. An agent never saves a note: you review each change in HackDesk and save it yourself.

Agent access is off by default.

## Turn it on

1. Open **Settings → AI** and turn on **Let coding agents use HackDesk** under **Agent access**.
2. Choose **Install Skill**. HackDesk adds a skill named `hackdesk` that shows agents how to connect. It always goes in `~/.agents/skills`, which Codex, Cline, Pi, Zed and other agents read, and in the skill folder of each of these agents found on your computer: Claude Code, Cursor, Gemini CLI, OpenCode, GitHub Copilot, Windsurf, Amp and Droid. If another skill named `hackdesk` is already in a folder, HackDesk leaves it alone. After installing another agent, choose **Update Skill** to add it there too.
3. Start a new agent session and ask about your notes, for example: "Find my notes about the release plan in HackDesk and summarize them."

Keep HackDesk open while the agent works. On Windows and Linux, closing the last window quits HackDesk; on macOS, HackDesk keeps running in the background with no windows, but drafts and proposals need an open window.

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
