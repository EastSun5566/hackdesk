/** Marks a skill folder as HackDesk's, so install and remove never touch another skill of the same name. */
export const AGENT_SKILL_MARKER = '<!-- Installed by HackDesk; Settings → AI → Agent access can remove it. -->';

/** The SKILL.md HackDesk installs for coding agents. It documents the agent bridge API in router.ts. */
export const AGENT_SKILL = `---
name: hackdesk
description: Search and read the user's HackDesk notes (Local Vault folders and the HackMD notes they opened), see the note they are editing, open new drafts, and propose edits they review in HackDesk. Use when the user mentions their HackDesk notes, the note they have open, or asks you to write or revise a note in HackDesk.
---

${AGENT_SKILL_MARKER}

# HackDesk

HackDesk, the HackMD desktop app, serves a local API while it is open and **Settings → AI → Agent access** is on.

## The hackdesk command

When \`command -v hackdesk\` finds it (the user installs it from **Settings → AI → Agent access**), use it: it finds the port and token itself, and turns Markdown into the JSON the API wants.

\`\`\`sh
hackdesk workspaces                      # JSON, as GET /v1/workspaces below
hackdesk search release plan             # JSON matches in the active workspace; --workspace <id>, --limit <n>
hackdesk read <noteId> > note.md         # the note's Markdown; --workspace <id> as in search, --json for all fields
hackdesk editor                          # the open tabs, as GET /v1/editor
hackdesk editor --content > base.md      # the active tab's text, unsaved edits included
hackdesk draft new.md                    # opens a new, unsaved draft (or pipe the text in)
hackdesk propose --base base.md new.md   # offers new.md for the active tab (--tab <tabId> for another)
\`\`\`

- \`propose\` waits until the user accepts or discards the change, then prints \`accepted\`, \`discarded\` or \`expired\`. If your shell would time out first, add \`--no-wait\`: it prints the proposal id, and \`hackdesk proposal <id>\` prints what became of it.
- \`--base\` must hold the text you changed, exactly as \`hackdesk editor --content\` printed it.
- An error prints HackDesk's message and exits with status 1.
- \`hackdesk <folder>\` opens a folder in HackDesk on the user's screen; run it only when they ask.

Without the command, use the API below.

## Connect

Read \`~/.hackdesk/agent-bridge.json\` (on Windows, \`%USERPROFILE%\\.hackdesk\\agent-bridge.json\`). It holds \`port\` and \`token\`, both new each time HackDesk starts. If the file is missing or the connection is refused, ask the user to open HackDesk and turn on Agent access.

Send every request to \`http://127.0.0.1:<port>\` with the header \`Authorization: Bearer <token>\`. Give curl the header on standard input, never as an argument: other users of the computer can see a program's arguments.

\`\`\`sh
printf 'Authorization: Bearer %s\\n' "$TOKEN" | curl -s -H @- "http://127.0.0.1:$PORT/v1/status"
\`\`\`

Standard input then carries the header, so send a request body from a file: \`--data-binary @body.json\`.

Keep the token out of your replies and out of files.

## Read

| Request | Returns |
| --- | --- |
| \`GET /v1/workspaces\` | Workspaces: \`id\`, \`kind\` (\`local\` or \`hackmd\`), \`name\`, \`active\`, \`noteCount\`. |
| \`GET /v1/search?q=<text>&workspace=<id>&limit=<1-50>\` | \`matches\` (\`noteId\`, \`title\`, \`snippet\` with the match in bold) in one workspace. |
| \`GET /v1/notes/<noteId>?workspace=<id>\` | \`note\`: \`title\`, \`content\` (Markdown), \`cached\`. |
| \`GET /v1/editor\` | The open tabs (\`tabId\`, \`kind\`, \`noteId\`, \`uri\`: what the tab shows as \`hackmd://note/<id>\`, \`hackmd://team/<team>/note/<id>\`, \`vault://<folder id>/<path>\` or \`draft://<id>\`, null for an empty tab; \`workspace\`, \`title\`, \`unsaved\`) and \`activeTab\` with its current \`content\`, unsaved edits included, and \`selection\` (\`from\`, \`to\`, \`text\`). |

- HackMD workspaces hold only the notes the user opened in HackDesk; \`cached: true\` means the copy may be older than HackMD. For anything else on HackMD, use the official HackMD MCP server or \`hackmd-cli\`.
- Vault notes are read from their files as they are now.

## Write

Never change a note directly, and never edit files in a Local Vault folder yourself.

- **New note:** \`POST /v1/drafts\` with JSON \`{"content": "<markdown>"}\` opens an unsaved draft for the user.
- **Change an open note:** take the tab's \`tabId\` and \`content\` from \`GET /v1/editor\`, then \`POST /v1/proposals\` with JSON \`{"tabId": "...", "baseContent": "<the content you read>", "content": "<the whole new text>"}\`. HackDesk shows the user both versions. A \`202\` answer has a \`proposalId\`: check \`GET /v1/proposals/<proposalId>\` until \`status\` is \`accepted\`, \`discarded\` or \`expired\`. Accepted text is in the editor, unsaved; the user saves it.
- Only one proposal waits at a time (\`409 proposal_pending\`). \`409 stale\` means the note changed after you read it: read it again and redo your change.
- For a tab that is not active, the text from \`GET /v1/notes\` works as \`baseContent\` only while that tab has no unsaved edits.

Send JSON bodies with \`Content-Type: application/json\`.

## Errors

Errors are JSON: \`{"error": {"code": "...", "message": "..."}}\`.

- \`401\`: the token is old; read \`agent-bridge.json\` again (HackDesk restarted).
- \`409 no_window\`: no HackDesk window is open; ask the user to open one.
- \`409 draft_refused\`: the message says why, for example no workspace to save the draft in.
`;
