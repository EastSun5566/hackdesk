---
description: "Open HackMD and local Markdown notes in tabs and split panes, save and review versions, use templates, books, slides, AI, and dictation."
outline: deep
---

# Work with notes

Work with local Markdown files or HackMD notes in tabs and split panes. If you need to connect a workspace, see [Get started](./intro.md).

<EditorShowcase description="with project plan and release checklist open in separate panes, beside demonstration folders" />

## Choose a workspace

Open the workspace switcher at the top of the sidebar or press **Cmd+Shift+O** / **Ctrl+Shift+O**.

- **My Workspace** holds your personal HackMD notes.
- **Pinned** and **More** list your teams. Hover a team to pin it, or drag a pinned team to reorder it.
- **Local** holds your Markdown folders, each listed by its folder name. **Add local folder** beside the heading opens another one.
- **Local workspaces** show several folders together. Create and edit them in **Settings → Vault → Workspaces**. Reorder folders by dragging them, using **Move Up** or **Move Down**, or pressing **Alt+↑** or **Alt+↓**.
- **History** shows recent HackMD browsing activity.

**My Trash** and **Team Trash** appear above account controls. Toggle the sidebar with **Cmd+B** / **Ctrl+B**.

Switching Local Vaults restores each vault's own tabs and recoverable drafts. Files are not uploaded to HackMD.

## Find and organize notes

Use **Search notes** to find titles, tags, or text. **View options** controls search scope, sorting, and filters.

Text search covers all notes in a Local Vault. For HackMD, it covers only notes you have opened in HackDesk. Results show the search coverage.

Opened HackMD notes remain readable offline, including after a restart. **Cached** means the copy may be older than HackMD. Manage these copies in **Settings → General → Offline and search**.

Create a folder with **New Folder**. Drag notes and folders to move them, or use **Move Note to Folder…** in the Command Palette. Use a folder's menu to rename or delete it. Local deletion uses the system trash; HackMD deletion affects remote notes.

Select several notes and folders to move, copy, or delete them together: **Cmd-click** / **Ctrl-click** adds or removes one, and **Shift-click** selects everything between. Then drag any of them, or right-click for what you can do with all of them. Click a note, or press **Escape**, to go back to one.

Press **Cmd+Z** / **Ctrl+Z** in the sidebar to undo a move, however many notes and folders it had, and **Cmd+Shift+Z** / **Ctrl+Shift+Z** to make it again. HackDesk remembers the moves you made in this window until you close it. In the editor, the same keys undo your typing.

Drag Markdown files from Finder, File Explorer, or another app onto the sidebar to add copies; the originals stay where they are. A Local Vault also takes whole folders with their images and other files. Drop a folder on **Files** to choose between copying it and opening it where it is. Hold files over a closed folder to open it.

In a Local Vault, you can also drag notes and folders out of the sidebar into Finder, File Explorer, or another app, one or several at a time. The other app gets the files as they were last saved, and yours stay where they are.

Copying and pasting works too. Select a folder or note in the sidebar and press **Cmd+V** / **Ctrl+V** to add files copied in another app. In a Local Vault, **Cmd+C** / **Ctrl+C**, or **Copy File** and **Copy Folder** in the row's menu, copies the file or folder itself, to paste in HackDesk, Finder, File Explorer, or another app.

Press **Cmd+P** / **Ctrl+P** to find notes and folders in **Quick Open**. Press **Cmd+Shift+P** / **Ctrl+Shift+P** to find actions in the **Command Palette**.

## Arrange tabs and panes

Press **Cmd+T** / **Ctrl+T**, or choose **New Tab**, for an empty page with search and recent notes. In **Settings → Editor → New tab opens**, choose **Duplicate current note** to reuse the current note instead. Empty pages are not restored after restart.

Drag a tab's icon or title to reorder it, move it to another pane, or split at a pane's edge.

1. Choose **Pane actions → Split Right** (**Cmd+\\** / **Ctrl+\\**) or **Split Down** (**Cmd+Shift+\\** / **Ctrl+Shift+\\**).
2. Open a note in the new pane.
3. Drag the divider to resize, or choose **Equalize Pane Sizes**.

Split the editor into up to six panes. Closing a pane’s last tab removes that pane if another pane is open.

Choose **Zoom pane**, or press **Cmd+Shift+Enter** / **Ctrl+Shift+Enter**, to fill the editor area with one pane. Repeat to restore the layout. Use **Move Tab to Next Pane** to move a tab between panes.

For distraction-free writing, press **Cmd+.** / **Ctrl+.** to enter [Hack Mode](./keyboard-navigation.md#write-in-hack-mode).

## Save changes

Press **Cmd+S** / **Ctrl+S** to save the active note. A dot on its tab marks unsaved work, saving, or a problem. It disappears after a successful save.

The note header shows its location. Choose a workspace or folder there to reveal it in the sidebar. Toolbar actions appear on hover or keyboard focus, and stay visible while edits are unsaved.

If a note is open in two windows of the same workspace, both show what you type, and saving in one saves it for both.

HackDesk keeps recovery copies of unsaved edits. If a backup fails, save or copy the text. If a note changes elsewhere, review the conflict before saving again.

## Review versions and conflicts

For a HackMD note, choose **More actions → Version History…**. Select a version to compare it with the saved HackMD content, or choose **Full text**. Unsaved edits are excluded. Use **Restore into Editor** to load a version for editing, or open it as a new draft. Confirm before replacing unsaved edits, then save when ready. Local Vault notes do not have HackMD version history.

If a note changes elsewhere, choose **Compare with disk** or **Compare with HackMD** in the conflict message. The latest saved content appears beside **Your draft**. Opening the comparison does not save or replace your edits.

## Start from a template

Templates are notes in a top-level **Templates** folder in the current workspace, including Local Vaults and teams.

- Choose **New Note from Template…** from the File menu or Command Palette. Edit the new draft, then save it.
- Choose **Save as Template** from a note's **More actions** menu to copy it into Templates. HackDesk creates the folder if needed.

Template content is copied as written; placeholders are not expanded. To use a template from HackMD on the web, copy it into the **Templates** folder.

## Link and embed notes

In a Local Vault, link by relative path: `[Plan](./plan.md)`. In HackMD, use the note URL: `https://hackmd.io/@you/plan`.

Type `[text](` to pick a note, or `{%hackmd ` to pick an embed. When pasting a URL, choose **URL**, **Reference**, or **Preview**. Standalone embeds and previews appear as cards with an **Open** button.

To open a link while writing, hold **Cmd** (macOS) or **Ctrl** (Windows and Linux) and click it. The status line shows where the link under the pointer goes. Known notes open in tabs; other links open in your browser. Resolving an unknown HackMD note makes an API request. **Note Details → Backlinks** lists backlinks across the Local Vault or the HackMD notes you have opened.

For local images, use a path relative to the note, such as `![Diagram](./images/diagram.png)`. Paths must stay inside the vault. New drafts need to be saved before relative images can resolve.

Images uploaded to private HackMD notes show when the connected account can view them.

### Insert Markdown syntax

Start typing syntax to see suggestions. Use arrow keys and Enter to choose, or Escape to dismiss.

| Start typing | Suggestions |
| --- | --- |
| `:smi` | Emoji |
| Three backticks followed by a letter | Code languages and diagrams |
| `:::w` | Container styles |
| `{%` at the start of a line | Embeds |
| `> [!` | Alerts |
| `<!-- .` | Slide and element attributes |
| Front matter keys and values | Metadata and slide options |

HackMD tag fields also suggest existing tags. New code blocks and containers include a closing line.

## See and rearrange the outline

Choose **Show Outline** in the toolbar of a note, or from the View menu or the Command Palette. The outline replaces the editor in that tab and lists the note's headings, each with the number of words in its section. Click a heading to go there; choose **Show Outline** again to go back to where you were. For both side by side, choose **Split Pane Right** in a pane with only that tab, then **Show Outline** in one of the two.

Drag a heading to move its section with everything under it. Drag it left or right to change its level: the line shows where the section goes, and a label shows the new level. Blank lines and slide separators between sections stay where they are.

| Key | Action |
| --- | --- |
| Up, Down | Select a heading |
| Left, Right | Fold or unfold a section |
| Enter | Go to the section |
| Alt+Up, Alt+Down (⌥ on macOS) | Move the section |
| Alt+Left, Alt+Right | Change its level |
| Ctrl+Z, Ctrl+Shift+Z (⌘ on macOS) | Undo or redo what you did in the outline |

Headings in quotes, lists, `:::` containers and `<details>` are not sections, so they stay with the text around them.

## Read books

A book note uses headings and bulleted links as its table of contents. Each open book has its own tab, with **Book contents** beside the editor. For another note, choose **Open as Book** from **More actions** or the Command Palette.

Choose a chapter, or use **Previous Chapter** and **Next Chapter**. Chapters follow the same link rules as other notes. Edit the table of contents and save to update it. **Close book** hides the contents.

## Present slides

To see a note as slides while you write, choose **Show Slides** in the toolbar of a note with `type: slide`, or from the View menu or the Command Palette for any note. The slides replace the editor in that tab; choose it again to go back. For both side by side, choose **Split Pane Right** in a pane with only that tab, then **Show Slides** in one of the two. The slides follow your typing, and each tab remembers its slide.

To present, choose **Present** from **More actions**, the View menu, or the Command Palette. Slides open in a separate window and include unsaved edits. Notes with `type: slide` also show Present in the toolbar.

- Use `---` on its own line, with blank lines above and below, for a new slide; use `----` for a slide below. These separators also apply inside code blocks.
- Start a line with `note:` for hidden speaker notes.
- Use `<!-- .slide: ... -->` and `<!-- .element: ... -->` for slide and element attributes.
- Set the theme, transition, and controls through `slideOptions` in front matter. Script-loading options are ignored.

Arrow keys or Space advance, and **O** opens the overview. Press **F** for full screen. **Escape** leaves full screen, then closes the presentation window. Math is supported; embeds and diagrams remain text. Themes use system fonts instead of remote web fonts.

## Write with AI

Install and sign in to the Codex or Claude CLI, then enable the provider in **Settings → AI**. AI is off by default. To [hide it altogether](./plugins.md#turn-off-ai-dictation-or-quick-hack), use its switch in **Settings → Plugins**.

HackDesk also works with OpenCode, Gemini CLI and GitHub Copilot CLI through the [Agent Client Protocol](https://agentclientprotocol.com). They appear in **Settings → AI** once they are installed. HackDesk starts each one with its tools turned off, including tools from MCP servers you set up there. This needs Copilot CLI 1.0.123 or later, and does not work with Gemini CLI on a computer that has system-wide policies.

On a Mac with Apple silicon and macOS 26 or later, you can enable **Apple Intelligence** instead: it uses the model built into macOS, needs no account, and keeps the text on your Mac. Turn on Apple Intelligence in System Settings first. The model is small, so it suits short selections. HackDesk sends it only the selected text, instructions and note title, and asks you to select less when the text does not fit.

Select text and press **Cmd+K** / **Ctrl+K**. Choose an action, review the result, then **Replace**, **Insert**, or **Discard**. Use **Compare changes** for a full-note comparison. For the whole note, choose **Ask AI…** from the Command Palette.

Save custom prompts in **Settings → AI**. Except with Apple Intelligence, requests use your CLI account and send note text and context to the provider. Read the [privacy and network details](./code-signing-policy.md#privacy-and-network-behavior).

### Work with coding agents

Local agents can see what you have open, read and edit notes, and run HackDesk's commands. Follow [Work with coding agents](./agents.md) to set up access.

## Dictate

On macOS 26 or later, Windows (x64), and Linux, enable **Settings → Dictation**, choose a language, and download the speech model. On Windows and Linux, one 850 MB model recognizes every language in the list; it uses about 1 GB of memory while you dictate. You can delete it in the same place.

1. Press **Cmd+Shift+D** (**Ctrl+Shift+D** on Windows and Linux) in a note. On macOS, allow microphone access when prompted.
2. Speak. On Windows and Linux, the text appears each time you pause.
3. Press the shortcut again or **Enter** to insert the text, or **Escape** to cancel.

A recording stops after five minutes. Speech recognition runs on your computer; HackDesk does not save the audio. With AI enabled, select **Clean up dictation** to review a revised version before replacing the text.

To [hide dictation altogether](./plugins.md#turn-off-ai-dictation-or-quick-hack), use its switch in **Settings → Plugins**.

## Edit Note Details

Choose **Rename Note** from **More actions** or the Command Palette to change a saved note's title. In a Local Vault, this also renames the file.

Open **Note Details** for comments and backlinks. For HackMD notes, choose **More actions → Note Settings…** for metadata or **Share Note…** for permissions and links.

For capture outside the main window, use [Quick Hack](./quick-hack.md). For themes, app icons, and editor modes, [customize HackDesk](./config.md).
