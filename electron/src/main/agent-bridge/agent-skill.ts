/** Marks a skill folder as HackDesk's, so install and remove never touch another skill of the same name. */
export const AGENT_SKILL_MARKER = '<!-- Installed by HackDesk; Settings → AI → Agent access can remove it. -->';

/** The SKILL.md HackDesk installs for coding agents. It only leads to `hackdesk help`, which fits the HackDesk that runs. */
export const AGENT_SKILL = `---
name: hackdesk
description: See what the user has open and selected in HackDesk, the HackMD desktop app; find, read and edit their notes (Local Vault folders and the HackMD notes they opened); run HackDesk's commands and those of its plugins; and write plugins that add to HackDesk. Use when the user mentions HackDesk, their notes in it, the note or text they are looking at, or a HackDesk plugin, or wants HackDesk to do something new or different.
---

${AGENT_SKILL_MARKER}

# HackDesk

Run this first. It prints the guide, from the HackDesk that is open:

\`\`\`sh
hackdesk help
\`\`\`

When the user says "this note" or "this part", \`hackdesk state\` tells what they have open and selected.

- If there is no \`hackdesk\` command, look for \`~/.local/bin/hackdesk\`. If that isn't there either, ask the user to choose **Install Command** in HackDesk, in **Settings → AI → Agent access**. On Windows, **Copy Folder Path** there gives the folder to add to \`Path\`.
- If it says that HackDesk isn't open or agent access is off, ask the user to open it and to turn on **Agent access** there.
- Never edit the files of a Local Vault folder yourself: the user may have edits in HackDesk that aren't saved.
`;
