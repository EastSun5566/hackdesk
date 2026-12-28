# RFC 0002: Agents can do what people can

- Status: Draft
- Created: 2026-12-25
- Builds on: [RFC 0001](0001-plugin-system.md), whose "Agents" section this replaces, except for the `plugin` commands

## Summary

What a person can see or change in HackDesk, an agent can see or change with the `hackdesk` command. Agents edit notes
directly; the change is unsaved and can be undone. What can't be undone, or reaches outside HackDesk, a person confirms.

HackDesk has one list of commands. The menus, keys, palette, plugins and agents all use it, so a new command reaches
agents without anyone writing an API for it.

This replaces today's agent API. Nothing keeps the old shape.

## Why

- Agents can run plugins' commands but none of HackDesk's own, about 80. They can't open a note, move to a heading or rename.
- Every change waits in a dialog, one at a time, and sends the whole note twice.
- A new feature needs a route, a shell command, the same command again in PowerShell, and a paragraph in the skill. The
  two scripts are over 900 lines, much of it reading and writing JSON with `awk`.

## Why the API can change freely

Its only documented users are agents, which learn it from the skill, and the `hackdesk` command. Both come with
HackDesk, which rewrites an installed skill when it is out of date. Four things need care:

- **An agent session that is already open** still has the old skill in its context. A command that is gone answers
  with the one to use now, and any unknown command says to run `hackdesk help`.
- **An AppImage's command is a copy**, not a link. After this change it says to choose **Update Command**. Later changes
  won't need that, as the command no longer knows what HackDesk can do.
- **The plugin API is a separate promise.** `hd.*` and `plugin.json` keep RFC 0001's versioning.
- **An agent that calls the API itself**, without the command, gets an answer for each old address that says what to run
  now, instead of "not found".

## Principles

1. **The same command, not the same shape.** Agents and people run the same code, with the same checks. What agents
   type and read is designed for them: text, URIs and exact words, not tab ids and character positions.
2. **Name the target.** A command takes the note's URI. Only without one does it use the active note, so switching tabs
   while an agent works never changes the wrong note.
3. **HackDesk explains itself.** The list of commands, their arguments and what they need come from the running app.
4. **Answer when it is done.** Exit status 0 means that it happened, not that it was sent.
5. **Ask when undo can't help.** HackDesk asks before what can't be undone and what reaches outside it, not before each edit.

## The command

```text
hackdesk state                        window, workspace, open tabs, active note, selection, unsaved notes
hackdesk list | search <text>         notes, each with its URI
hackdesk read [<uri>]                 the text, unsaved edits included
hackdesk edit [<uri>] --old … --new … replace a piece of text
hackdesk write <uri> --version <v>    replace all of it with standard input
hackdesk new                          a new note from standard input
hackdesk commands [<text>]            the other commands: arguments, effect, and why one can't run now
hackdesk run <id> [--<argument> …]    run one
hackdesk answer <id>                  what the user said to a question that was still waiting
hackdesk watch                        a line of JSON for each change, until it is stopped
hackdesk help [<command>]             the guide
```

These are commands in the list too, with a short name because agents use them most. `hackdesk <folder>` still opens a
folder, so there are few of them.

```text
user:  Make this shorter.
agent: hackdesk state
         {"note":{"uri":"vault://k3/Weekly.md","title":"Weekly","version":"9f2c1a","unsaved":false},
          "selection":{"line":12,"text":"In conclusion, we have decided to …"}, …}
       hackdesk edit vault://k3/Weekly.md --old "In conclusion, we have decided to …" --new "We will …"
         Edited line 12. Not saved.
```

### Editing

- `--old` has to be in the note exactly once. When it isn't, the edit fails and says how many there are. It also catches a
  note that changed since the agent read it, without a version to pass around.
- `write` replaces the whole text, so it needs `--version`: a short hash of the text the agent read, which `state` and
  `read --json` give. It fails when the note has changed since.
- Edits go through RFC 0001's documents, so they reach every window and fit around what the user is typing.
- `--review` shows both versions and waits. The user can ask an agent for that.

### Undo

Today ⌘Z takes back only what was typed in that view, so it would skip an agent's edit. To "edit directly" we need:

- **The note is open:** its editor applies the edit as one step of its own history, as it does when a proposal is accepted.
  With the note in several panes, that is the one used last.
- **It is not open:** the text is kept as unsaved, and the note opens in a tab in the background. RFC 0001 saves a
  plugin's edit of such a note at once; for an agent that would leave nothing to undo.
- **Both:** the tab says that an agent edited it, in every pane. From there the user sees the changes and can undo them
  all. That keeps what the user typed since. Where the user changed the agent's own words, those stay, and HackDesk says
  so. The mark goes away when the note is saved, the changes are undone, or the user chooses to keep them.
- **At most 10 notes** that the user didn't have open can wait with an agent's edits. The next edit of another one fails
  until the user saves, undoes or keeps some, so a note that tells an agent to change every note can't fill the window with tabs.

## What each command may do

Every command says what its effect is. Adding one without it fails the type check. One that agents can't run says why,
and a test lists those.

| Effect | Examples | When an agent runs it |
| --- | --- | --- |
| `read` | search, versions, selection | Runs |
| `view` | open a note, split a pane, show the sidebar | Runs |
| `edit` | change text, new note | Runs. Unsaved, can be undone |
| `save` | save, rename, move, new folder | Runs when **Let agents save** is on. It is off at first |
| `confirm` | delete, share, dictate, ask AI, copy to the clipboard | The user confirms in HackDesk, each time |
| `never` | read a token, change agent access, answer a confirmation | Refused |

- `confirm` is for what can't be undone and for what reaches outside HackDesk: the microphone, an AI provider, the clipboard,
  the browser or another app. An agent seldom needs those, as it has its own ways.
- A command whose effect depends on what it is given counts as the strongest one. Closing a tab is `confirm`, but asks only
  when that would lose unsaved text.
- HackDesk does what the user agreed to, and nothing else: when a command would ask something different by then, it asks again.
- A command that opens a dialog for people takes the answers as arguments: `run rename-note --note <uri> --title "Plan"`.
- Plugins' commands say their effect in `plugin.json`. One that doesn't is `edit`. HackDesk can't check it: a plugin is
  trusted code (RFC 0001, Trust).

**What this protects against:** an agent's mistake, and a note whose text tells an agent to do something. **What it
doesn't:** a program that means harm. It runs as the user, and can change the files of a vault without HackDesk.

### Waiting for the user

An agent's shell may give up before the user answers. So a command that asks waits 50 seconds, then prints that the
question is still open, with its id, and exits with a status of its own. The question stays in HackDesk, and
`hackdesk answer <id>` waits for it in the same way. The guide says never to run the first command again. `--review`
works like this too.

HackDesk shows one question at a time. A command that needs another fails at once and says so, as a queue would teach
people to click through it. A question ends after an hour, or when the note it is about has changed so that it no longer
fits. HackDesk then closes it at once, so a late click can't do anything, and `answer` says `expired`. HackDesk forgets its
questions when it quits. For an id it doesn't know, `answer` says that it can't tell what happened, and to ask the user
before running the command again.

### Which notes agents can read

At first, those they can read today: Local Vault notes, and the HackMD notes the user opened in HackDesk. A separate
switch, off at first, adds the HackMD notes the user never opened. It is separate because it shows agents, and their
providers, far more notes. While it is off, a command that needs such a note fails and names the switch.

## How it works

```text
menus · keys · palette ──┐
hackdesk (CLI) ──────────┼── one list of commands ── checks (effect, target, arguments) ── handler
plugins · MCP, later ────┘
```

**The CLI only passes things on.** It sends its arguments and standard input to HackDesk, prints what comes back and
exits with the status it was given. HackDesk reads the arguments, so help, errors and new commands need no change in the
scripts. The scripts keep three jobs: opening HackDesk, opening paths, and handling the token.

```text
POST /run    arg=edit  arg=vault://k3/Weekly.md  arg=--old  arg=…   stdin=…
200          Hackdesk-Exit: 0, then the output
```

`watch` is one more job, as its answer comes in parts: the first line has what `state` says of the window, and each later one
only what changed. The scripts say that they can print it, so a copy from before `watch` answers with **Update Command**.

The bridge keeps its loopback address, token, and refusal of browsers. HackDesk never opens a file an argument names: text
comes in through standard input.

**With several windows,** `state` describes the one used last, and a command without a target works there. There is no
`--window`: a note's URI is enough to edit it, whichever window has it. We add the option when someone needs it.

**The skill is short.** It says what HackDesk is, when to use it, and to run `hackdesk help`. The guide comes from the running
app, so it always fits it.

**Knowing what the user looks at.** An agent asks with `hackdesk state`, and the skill tells it to when the user says "this
note" or "this part". HackDesk adds nothing to an agent's messages by itself; see the hook under Alternatives considered.

**MCP** can be another way in to the same list, for agents without a shell. We add it when someone needs it.

## Plan

1. **One list.** Give each command an effect, a target and arguments. The app behaves as before.
2. **See and show.** The new CLI and `/run`, with `state`, `list`, `search`, `read` and every `view` command. The old API goes.
3. **Edit.** `edit`, `write`, `new`, undo and the mark on the tab.
4. **Save and confirm.** Both switches, and the question in HackDesk.
5. **Follow along.** `watch`.

Steps 2 and 3 ship in one release, so agents never lose the ability to write.

## Alternatives considered

- **Review every change.** Safe, but small edits in a row become a row of dialogs. Undo gives the same way back, afterwards.
- **MCP first.** It fits agents without a shell, but its tool descriptions take room in every conversation, and people can't
  use it in a terminal. It would also not answer the harder questions here: targets, undo and effects.
- **Claude Code's editor protocol.** It sends the selection as it changes, but we found no public specification, and other
  agents don't use it.
- **A hook that adds the active note and the selection to each message.** It saves the agent a command. But it runs in every
  folder the agent works in, so a selection from a private note would go along with unrelated work, and the user wouldn't see
  it before sending. It also means changing the settings files of Claude Code and Codex. We look at it again if agents often
  forget to ask for `state`, and then as a plugin for those agents, which the user installs and can turn on for one project.
- **Approving each program**, as the Ardia browser does. Many agents run as `node` or `python`, which can't be told apart
  safely, so the user would be asked again and again. The switches are for all agents alike.
