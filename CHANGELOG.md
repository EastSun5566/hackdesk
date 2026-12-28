# Changelog

All notable changes to this project will be documented in this file. See [standard-version](https://github.com/conventional-changelog/standard-version) for commit guidelines.

## [2.0.0-beta.17](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.16...v2.0.0-beta.17)

### Files and editing

* Select several notes or folders in the sidebar and move them together. Drag Markdown files in from your file manager, and copy, paste, or drag files out of a Local Vault. Undo and redo sidebar moves with **Cmd+Z** / **Ctrl+Z** and **Cmd+Shift+Z** / **Ctrl+Shift+Z**.
* See the same unsaved edits in every tab or window showing a note in the same workspace. Save once for all of them, and recover unsaved text after restarting HackDesk.
* Use **Show Outline** to navigate headings or drag a section to move it. Use **Show Slides** to preview slides in the note's tab as you write.
* Open links with **Cmd-click** / **Ctrl-click** and see their destinations in the status line. Images in private HackMD notes now appear when your connected account can view them.

### Plugins and coding agents

* Add, reload, or turn off your own plugins in **Settings → Plugins**. Plugins can add commands, views, code fence renderers, and note providers. Use **Go Back** to restore a previous working version. See [Extend HackDesk with plugins](https://hackdesk.eastsun.me/plugins).
* With Agent access enabled, local agents can see open tabs, show notes, run supported commands, and make unsaved edits. Use the robot icon on a note's tab to view, keep, or undo those edits. Saving stays in your hands. See [Work with coding agents](https://hackdesk.eastsun.me/agents).

### AI and dictation

* Use OpenCode, Gemini CLI, or GitHub Copilot CLI for AI writing alongside Codex and Claude. On Apple silicon with macOS 26 or later, Apple Intelligence can rewrite selected text on-device. **Ask Your Notes** has been removed.
* Dictate on Windows x64 and Linux with a local model. The first setup downloads an 850 MB model. AI and Dictation can each be turned off in **Settings → Plugins**.

### Beta notes

* Beta installers are unsigned and use manual updates. Save open notes and quit HackDesk before replacing it. On Linux, you can install the next beta's `.deb` over the previous one.

## [2.0.0-beta.16](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.15...v2.0.0-beta.16) (2026-12-21)

### Startup and quick capture

* Open HackDesk at login from **Settings → General → Startup**. Turn on **Start in background** to launch without a window. On Windows and Linux, this requires **Keep running in the tray**.
* On Windows and Linux, opt in to **Keep running in the tray** to use Quick Hack after closing the last window. Click the tray icon or launch HackDesk again to reopen the window.
* Open Markdown files directly from your file manager's **Open With** menu. HackDesk opens the note in its existing folder or adds the folder to the sidebar.
* Keep the main window and Quick Hack within the work area on small or scaled displays.

### Linux

* Download an AppImage or a Debian package for x64 or Arm64. From the AppImage, use **Settings → General → Add to Menu** to add a launcher with a **Quick Hack** action.
* Improve window startup and tray behavior on Wayland, and fix how HackMD tokens are stored on desktops using GNOME Keyring or KDE Wallet.
* Let the input method handle composition keys when typing Chinese with fcitx5 on X11 or Wayland.

### Editor and navigation

* Find local workspaces, folders, and teams by name in the workspace switcher. Press Esc once to close Quick Open when launched with **Cmd+P** or **Ctrl+P**.
* Use **Translucent notes** on macOS to extend window translucency into the editor. Inter and Source Code Pro are bundled, so the default fonts are available offline.

### Beta notes

* Beta installers are unsigned and use manual updates. Save open notes and quit HackDesk before replacing it. Linux users who install the `.deb` can install the next beta's `.deb` over it.

## [2.0.0-beta.15](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.14...v2.0.0-beta.15) (2026-12-03)

### Agent access

* Use **Set Up Agent Access…** in **Settings → AI** to enable access and choose whether to install the agent skill and `hackdesk` command. Agent access is off by default. You still review proposals and save changes yourself.
* Apply Agent access and offline note settings after you repair the settings file and retry startup.

### Navigation and editing

* Find notes and folders with Quick Open (**Cmd+P** / **Ctrl+P**). Run commands with **Cmd+Shift+P** / **Ctrl+Shift+P** and switch workspaces with **Cmd+Shift+O** / **Ctrl+Shift+O**.
* Scan Local Vault folders with fewer filesystem calls, which helps on network and mounted drives.
* Preserve column alignment and extra cells when editing a table cell or adding a row with Tab or Enter.
* Use consistent icon stroke weights across sizes. Shorten settings text, dialog instructions, and user guides.

### Beta notes

* Beta installers are unsigned and use manual updates. Save open notes and quit HackDesk before replacing it.
* Select Local Vaults from the workspace switcher's **Local** list. The search field filters teams. Press Esc twice to close Quick Open. Follow [#466](https://github.com/EastSun5566/hackdesk/issues/466) for vault search and Esc behavior.

## [2.0.0-beta.14](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.13...v2.0.0-beta.14) (2026-11-29)

### Terminal and coding agents

* Run `hackdesk .` to open a folder or `hackdesk notes.md` to open a Markdown file from the terminal. On macOS, you can also open Markdown files from Finder or drop folders and notes onto the HackDesk Dock icon.
* Enable **Agent access** under **Settings → AI** to let local coding agents search and read notes, open drafts, and propose edits you review in HackDesk. Agent access is off by default. See [Work with coding agents](https://hackdesk.eastsun.me/agents) for setup.

### Editor

* Render Mermaid diagrams in live preview with colors that follow your theme. Use `$$…$$` for KaTeX math in diagram labels.
* Match HackMD's alert titles, metadata tags, and spoilers. Keep undefined reference links and unfinished container markers visible, and complete alerts and containers while typing.
* Remove the auto-paired closing marker when you type `* ` to start a list. Improve Helix and Vim prompts, completions, and pending-key hints.

### Workspaces and appearance

* Restore each HackMD account's own workspace, tabs, drafts, and recent notes. Use **Remove from History** to hide a recent note from the list until you open it again. Team workspaces stay under **More** until you pin them.
* Improve folder moves and drop targets. Resize the sidebar and snap back to its preferred width.
* Use HackDesk's window controls on Windows and Linux, and press `Alt` to show the menu. Use the Secret Service keyring on more Linux desktops.

### Beta notes

* Beta installers are unsigned and require manual updates. Save open notes and quit HackDesk before replacing it.
* After upgrading, HackDesk assigns the previous shared HackMD workspace state to the first active account and keeps a backup. Local folders remain available across accounts.

## [2.0.0-beta.13](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.12...v2.0.0-beta.13) (2026-11-20)

### Workspaces and panes

* Open multiple windows and local Markdown folders. Save named workspaces to keep a set of folders together in the sidebar.
* Connect multiple HackMD accounts and switch between them, with a separate saved token for each account.
* Use tabs in each pane. Drag tabs between panes or to an edge to split the workbench.
* Group folder-less HackMD notes by their first tag. Keep folder structure when sorting notes.
* Use Note Settings for metadata, Share Note for permissions and links, and Note Details for comments and backlinks.

### Writing and appearance

* Pin Quick Hack to capture several ideas, use the shortcut again to close it, and choose custom shortcuts. Write highlighted Markdown with list continuation and formatting keys.
* Improve code fences, line numbers, inline HTML, math, image sizing and containers. Collapse front matter and search from a floating Find in Note card.
* Keep each book in its own tab and present slides in a separate window, with optional full screen.
* Choose code syntax colors, window translucency and more app icon styles in Settings.
* Save Settings changes automatically and reset individual sections to their defaults.
* Reduce startup work, build large folder trees near the visible area, and reuse preview widgets while moving through long notes.

### Fixes and beta notes

* Track each note's save state independently. Keep editor focus after saving or closing a dialog, and cancel pending token checks when Settings closes.
* Beta installers remain unsigned and use manual updates. Quit HackDesk before replacing it.
* Local-folder settings migrate on first launch. Save your work and back up app data before downgrading; beta.12 cannot read the new multi-folder settings.
* Chinese IME behavior in Helix and Kakoune still needs manual verification. Kakoune remains experimental.

## [2.0.0-beta.12](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.11...v2.0.0-beta.12) (2026-11-09)

### Workbench

* Refresh the sidebar, Settings, menus and account controls with HackMD-style surfaces and compact rows.
* Drag folder rows to move them inside another folder or before or after it. Browse personal and team Trash in the sidebar.
* Open an empty New Tab page, or choose Duplicate current note in Settings → Editor.
* Reduce sidebar work while typing, searching and resizing.

### Appearance and fixes

* Use a proportional font for prose, keep code monospace, and choose installed fonts in Settings. Improve CJK fallbacks and add Smooth text.
* Keep wide content inside its editor pane and cancel appearance previews when Settings closes from outside.
* Keep resize handles clear of the sidebar scrollbar and update folder drop targets during fast drags.

### Beta notes

* Electron is updated to 44.10.2, including protection against compromised TLS intermediate certificates.
* Beta installers remain unsigned. Automatic updates remain disabled. Download beta.12 manually and close the previous version before opening it.
* Folders start collapsed. Earlier folder expansion preferences are not carried over. Empty New Tab pages are not restored after restart; note tabs and recoverable drafts are retained.
* Chinese IME behavior in Helix and Kakoune still needs manual verification. Kakoune remains experimental.
* Versions before beta.10 cannot restore newer workspace layouts, including tabs and unsaved drafts. Back up app data before downgrading.

## [2.0.0-beta.11](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.10...v2.0.0-beta.11) (2026-11-05)

### Start writing

* Write a recoverable draft on first launch without setting up an account or folder. Choose Local Vault or HackMD when you save.
* Keep initial drafts through canceled or failed setup and after a restart. All initial drafts move to the chosen workspace; only the selected draft is saved.

### Editor and settings

* Update Helix to 0.6.1 and Kakoune to 0.5.0.
* Mark AI and Dictation settings as experimental and add the Blog link to the docs.

### Beta notes

* Beta installers remain unsigned. Automatic updates remain disabled. Download beta.11 manually and close the previous version before opening it.
* Chinese IME behavior in the updated Helix and Kakoune modes still needs manual verification. Kakoune remains experimental.
* Versions before beta.10 cannot restore newer workspace layouts, including tabs and unsaved drafts. Back up app data before downgrading.

## [2.0.0-beta.10](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.9...v2.0.0-beta.10) (2026-11-03)

### Workbench

* Switch workspaces from the sidebar and see shortcuts for the current region at the bottom of the window.
* Run commands from the leader menu with Space outside text editing, or Cmd+J / Ctrl+J.
* Split panes right or down, move between them by direction, equalize their sizes, and zoom a pane.
* Focus on a note with Hack Mode, open Note Details as an overlay, and use a quieter layout with fewer dividers and shorter labels.

### Editing and fixes

* Complete emoji, code languages, containers, embeds, alerts, front matter, tags and slide attributes while typing.
* Preserve existing code blocks and YAML comments when accepting completions.
* Keep editor selection, scroll and undo history when splitting or collapsing panes, and restore pane sizes consistently.
* Use configured shortcuts in key hints, ignore held-key repeats in the leader menu, and show the correct Local Vault labels in the palette.
* Update dependencies for security fixes.

### Beta notes

* Beta installers remain unsigned. Automatic updates remain disabled. Download beta.10 manually and close the previous version before opening it.
* Older betas cannot restore beta.10's workspace layouts, including tabs and unsaved drafts. Back up app data before downgrading.

## [2.0.0-beta.9](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.8...v2.0.0-beta.9) (2026-10-28)

### Offline and search

* Read the HackMD notes you have opened, and the workspace lists you have seen, offline and after a restart. They are marked Cached; turn this off or clear it in Settings → General → Offline and search.
* Search notes now matches note text, in English and Chinese, and shows the matching words. Local Vault searches every note; HackMD searches the notes you have opened, without downloading others.

### Links, books, templates and slides

* Link and embed notes the way HackMD does: pick a note while typing `[text](` or `{%hackmd `, see embeds and `{%preview %}` as cards, open linked notes in a tab, and find backlinks under Note Details → Linked from.
* Read a HackMD book with its contents beside the editor and Previous / Next Chapter, or open any note as a book.
* Start notes from a top-level Templates folder with New Note from Template…, and save a note as a template.
* Present a note as full-screen reveal.js slides, with speaker notes hidden, slide and element attributes, stepped code highlights, math and themes from `slideOptions`.

### AI writing

* Ask Your Notes answers a question from the current workspace's notes with your Codex or Claude CLI, lists its sources and cites them as `[1]`, `[2]` that open the note. Follow-up questions keep the conversation.
* Compare AI changes against the whole note before replacing or inserting them.
* Version History and save conflicts share one comparison view with unified and split layouts.

### Maintenance

* Develop and build with Node.js 26 and pnpm 12, and update Zod and DOMPurify for security advisories.

### Beta notes

* Beta installers remain unsigned. Automatic updates remain disabled for beta builds. Download beta.9 manually and close the previous version before opening it.
* The first start builds a text index of the active Local Vault under `~/.hackdesk/cache`. HackMD notes are added to it only when you open them.
* Ask Your Notes sends your question and the matching passages to your AI provider, like other AI actions. Slides do not support speaker view or PDF export yet.

## [2.0.0-beta.8](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.7...v2.0.0-beta.8) (2026-10-21)

### Dictation

* Dictate into notes on macOS 26 or later with Cmd+Shift+D. macOS recognizes the speech on this Mac; turn dictation on and choose a language in Settings → Dictation.
* See what you say at the cursor as you speak. The text is inserted as one undoable edit when you finish, and Escape cancels without changing the note.
* Press Cmd+K right after dictating and choose Clean up dictation to remove filler words and fix punctuation with your AI provider.

### Beta notes

* Beta installers remain unsigned. Automatic updates remain disabled for beta builds. Download beta.8 manually and close the previous version before opening it.
* Dictation asks for microphone access the first time you use it. Each language's speech model downloads from Apple once through macOS.
* Dictation is not available on Windows, Linux or macOS versions before 26 yet.

## [2.0.0-beta.7](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.6...v2.0.0-beta.7) (2026-10-18)

### AI writing

* Use installed Codex and Claude CLIs from Settings → AI. Providers stay off until you enable them.
* Select text and press Cmd+K / Ctrl+K to rewrite, translate, summarize or run your own saved commands. Review results before replacing or inserting text.
* Choose models, inspect available usage information, and reorder saved commands. Improve Windows npm CLI detection and finish runs whose background processes keep output open.

### HackMD notes

* Browse and compare note versions, restore version content into the editor, save named versions and edit their names and descriptions.
* Restore personal notes from the HackMD trash and read note comments in Note Details.

### UI and reliability

* Preview Local Vault images relative to the note, including pasted attachments.
* Search Settings and jump to a field; use held-key navigation inside Settings. Keep onboarding compact and avoid scrollbar clipping.
* Render indented Markdown code correctly, retry transient HackMD reads and cancel image uploads without losing edits.
* Remove duplicated npm files from packaged apps while preserving third-party licenses and runtime dependency auditing.

### Beta notes

* Beta installers remain unsigned. SignPath test-certificate validation is separate from production signing.
* Automatic updates remain disabled for beta builds. Download beta.7 manually and close the previous version before opening it.
* Existing settings, vault identity, tabs, split panes and recoverable drafts are reused.
* AI requires a separately installed and signed-in CLI. Requests use that provider's service and account; they do not run an on-device model.

## [2.0.0-beta.6](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.5...v2.0.0-beta.6) (2026-10-14)

### UI and editing

* Keep editor text in a centered, readable column on wide windows.
* Align HackMD Neo light/dark colors, selections, and button states with the app theme.
* Improve shared controls and accessible names for tabs and collapsible sections.
* Refresh the English guides, safe demo screenshots, and documentation theme.

### Performance and reliability

* Ignore excluded directory events and bound Local Vault scanning concurrency.
* Reduce Inline Preview work in large documents and avoid repeated command palette searches.
* Recover the failing window and keep Quick Hack text available after renderer failures.
* Keep inline preferences separate from Settings Save feedback.
* Stabilize workspace drag smoke tests and extend macOS Quick Hack lifecycle checks.
* Verify packaged startup on macOS, Windows, and Linux in CI.

### HackMD

* Use conditional ETag reads when checking a note before saving.
* Offer Undo after deleting a personal note; team-note deletion remains irreversible.
* Show clearer reasons for HackMD API errors.

### Beta notes

* Beta installers remain unsigned. Production Windows and macOS signing is being prepared separately.
* Automatic updates remain disabled for beta builds. Download this version manually from GitHub Releases.
* Existing settings, workspaces, and recoverable drafts are reused. Close the previous version before opening this one.
* Keyboard navigation introduced in beta.5 remains available.
* Report beta issues at [github.com/EastSun5566/hackdesk/issues](https://github.com/EastSun5566/hackdesk/issues).

## [2.0.0-beta.5](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.4...v2.0.0-beta.5) (2026-10-09)

### Stability and recovery

* Kept each Local Vault's tabs, drafts, split panes, and navigation state separate, and improved note identity preservation after external renames or moves.
* Added recovery for unsaved edits after restart, including drafts whose original note is missing or unavailable.
* Preserved drafts when workspace backups fail and added recovery for damaged settings files.
* Kept delayed saves and image uploads attached to their original workspace and tab.
* Added checks for HackMD changes before saving and kept drafts available when a conflict is detected.
* Kept a Local Vault usable when one Markdown file is too large, and protected the vault root from folder operations.
* Refreshed HackMD fallback caches after writes and kept Mermaid styles inside their diagram.

### Security and release reliability

* Protected saved HackMD tokens with OS-backed encryption where available, strengthened Local Vault path checks, and hardened packaged Electron runtime flags.
* Updated affected dependencies and built download links from verified release assets.
* Added macOS lifecycle CI checks and made palette smoke tests more reliable.

### Keyboard navigation

* Added accessible tab/tree focus and F6 region switching, including both document panes.
* Added searchable Keyboard Shortcuts help and hints that follow custom or disabled bindings.
* Added contextual ? and / shortcuts, plus Ctrl+U/D half-page scrolling outside editors.
* Hold Cmd/Ctrl to reveal navigation codes for visible Workbench targets. Existing shortcuts keep their behavior; ordinary buttons receive focus before Enter runs them.

### Beta notes

* Beta installers remain unsigned. Follow the operating system's manual confirmation steps when opening them.
* Automatic updates remain disabled for beta builds. Download this version from GitHub Releases; existing settings under `~/.hackdesk` are reused.
* Save open notes before upgrading. Beta.4 cannot recover unsaved edits to existing notes after a restart; beta.5 adds that protection.
* Automated packaged startup checks on macOS, Windows, and Linux remain tracked in [#140](https://github.com/EastSun5566/hackdesk/issues/140). They are deferred from beta.5 and remain required before stable v2.
* Report beta issues at [github.com/EastSun5566/hackdesk/issues](https://github.com/EastSun5566/hackdesk/issues).

## [2.0.0-beta.4](https://github.com/EastSun5566/hackdesk/compare/v2.0.0-beta.3...v2.0.0-beta.4) (2026-10-01)

### Highlights

* Renamed Quick Capture to Quick Hack and corrected macOS close, background, and quit behavior.
* Added pinned team workspaces, drag-to-reorder navigation, and Command/Ctrl+1–9 workspace shortcuts.
* Added tab drag reorder within each pane, keyboard menu actions, and saved tab order.
* Kept workspace names full-width and revealed drag and pin controls on hover or keyboard focus.
* Improved command palette contrast, continuous folder guides, single panel dividers, Settings layout, Note Details focus rings, and notification layering.
* Improved Local Vault reliability with serialized scans, atomic note saves, stable folder selection, and correct recent-note restoration.
* Kept keyboard saves, settings recovery, and editor undo history consistent with the active note.
* Upgraded to Electron 44.4.5. macOS 13 or later is now required for v2 beta.

### Beta notes

* This is a prerelease intended for testing before the first stable v2 release.
* Beta installers are unsigned and require the operating system's manual confirmation.
* Automatic updates are disabled for beta builds. Download each beta from GitHub Releases.
* Existing v0.1.5 installs do not update to v2 automatically. Install v2 manually; settings under `~/.hackdesk` are reused.
* Report beta issues at [github.com/EastSun5566/hackdesk/issues](https://github.com/EastSun5566/hackdesk/issues).

## [2.0.0-beta.3](https://github.com/EastSun5566/hackdesk/compare/v0.1.5...v2.0.0-beta.3) (2026-07-18)

### Highlights

* Rebuilt HackDesk v2 as a desktop workspace backed by the HackMD API.
* Added local-first Markdown vaults with portable files, folders, attachments, and recovery.
* Expanded hackable settings for themes, typography, editor modes, shortcuts, and Quick Capture.

### Beta notes

* This is a prerelease intended for testing before the first stable v2 release.
* Beta installers are unsigned and require the operating system's manual confirmation.
* Automatic updates are disabled for beta builds. Download each beta from GitHub Releases.
* Existing v0.1.5 installs do not update to v2 automatically. Install v2 manually; settings under `~/.hackdesk` are reused.
* Report beta issues at [github.com/EastSun5566/hackdesk/issues](https://github.com/EastSun5566/hackdesk/issues).

### [0.1.5](https://github.com/EastSun5566/hackdesk/compare/v0.1.4...v0.1.5) (2026-05-27)


### Bug Fixes

* v2 updater flow ([f238e73](https://github.com/EastSun5566/hackdesk/commit/f238e738f68085b61387fcdfe68b118be3b89f56))

### [0.1.4](https://github.com/EastSun5566/hackdesk/compare/v0.1.3...v0.1.4) (2026-05-26)


### Bug Fixes

* extract release note ([be09c08](https://github.com/EastSun5566/hackdesk/commit/be09c08d7758eda3da835fa6c392734480120144))

### [0.1.3](https://github.com/EastSun5566/hackdesk/compare/v0.1.2...v0.1.3) (2026-05-26)

### [0.1.2](https://github.com/EastSun5566/hackdesk/compare/v0.1.1...v0.1.2) (2026-05-26)


### Bug Fixes

* release flow ([a864983](https://github.com/EastSun5566/hackdesk/commit/a864983ce5cf61d9388a335e77e8a27c91580cf3))

### [0.1.1](https://github.com/EastSun5566/hackdesk/compare/v0.1.0...v0.1.1) (2026-05-26)


### Features

* remove unnecessary action button on settings ([2232d5f](https://github.com/EastSun5566/hackdesk/commit/2232d5fdcb28f8ed519898d6588b80b8b6bf08ee))


### Bug Fixes

* **command-palette:** add Ctrl+P/N navigation and fix double scrollbar ([78f5ac4](https://github.com/EastSun5566/hackdesk/commit/78f5ac409d2208dc6773c001f928945fd2cb8a73))
* **command-palette:** keep preloaded palette ready and themed ([e8f3ad3](https://github.com/EastSun5566/hackdesk/commit/e8f3ad35e050d60915d82542e5d11bc47c1bfa0a))
* **command-palette:** reduce launch flash with hidden window and early theme ([5cfd6d2](https://github.com/EastSun5566/hackdesk/commit/5cfd6d2e613415ad5b75cc4711440c31eb585fb8))
* **command-palette:** reveal window after first paint is ready ([94627d4](https://github.com/EastSun5566/hackdesk/commit/94627d42c305acf674a1d03f78cadb5d6b611f08))

## [0.1.0](https://github.com/EastSun5566/hackdesk/compare/v0.0.7...v0.1.0) (2026-05-15)


### Features

* add new logo ([9a20210](https://github.com/EastSun5566/hackdesk/commit/9a20210fd1703074e1d31ec75ebc27b881e6648d))
* add team management ([bf0e79f](https://github.com/EastSun5566/hackdesk/commit/bf0e79f1b8865697637dac0d2e4716b6d72b54af))
* add team note creation and deletion ([b9e31c6](https://github.com/EastSun5566/hackdesk/commit/b9e31c6b49592d0bb416efbc1e76794e164a00e5))
* enhance command palette to display recent notes and improve visibility during search ([997debb](https://github.com/EastSun5566/hackdesk/commit/997debb3c5f1118ff62d3969684186a4ba1792d8))
* enhance command palette with team navigation and route search features ([eb5dd6a](https://github.com/EastSun5566/hackdesk/commit/eb5dd6add344346f046c0caa296ff79b94a9a0d9))
* enhance recent notes management with team support and improved serialization ([7741ee9](https://github.com/EastSun5566/hackdesk/commit/7741ee9ed3bffd92a4ba7a2fc3989337938f5dc3))
* enhance url handling for inline hackmd navigation and external links ([f515810](https://github.com/EastSun5566/hackdesk/commit/f51581075e673a28157c7ca562849eb1581a7015))
* impl settings management and command palette functionality ([3ea2b80](https://github.com/EastSun5566/hackdesk/commit/3ea2b807c8c18599cbb1b2bfc41913bc3959c1b5))
* improve log and trace ([58da880](https://github.com/EastSun5566/hackdesk/commit/58da880b786524d029fffd8351ab0c3a7876ebd7))
* improve styling and accessibility for command components and toaster ([d0828f8](https://github.com/EastSun5566/hackdesk/commit/d0828f89c8c7c0a31a06f80dfdd9b29fce223781))
* integrate hackmd api ([5b587cf](https://github.com/EastSun5566/hackdesk/commit/5b587cf5832796b011b4e545c2bf753148845d90))
* make settings to ui ([7274bbd](https://github.com/EastSun5566/hackdesk/commit/7274bbddae176bacbfdc0d28d3f48b092be60cb5))
* make settings window transparent on macos ([9331ffe](https://github.com/EastSun5566/hackdesk/commit/9331ffe6f555f44185e87b92cf8e165bd789c376))
* new logo 2 ([3de4e8c](https://github.com/EastSun5566/hackdesk/commit/3de4e8c2fafbbd669e9a83f072a79de5d4ef3ace))
* remove tmp logo ([e928fc7](https://github.com/EastSun5566/hackdesk/commit/e928fc78f2abe4782fc310ba9265db6f38897ea7))
* run upgrade script ([a39cdf2](https://github.com/EastSun5566/hackdesk/commit/a39cdf25009693f86ee048338dd8e5f7a0011f90))
* update deps and refactor settings handling ([7cf863e](https://github.com/EastSun5566/hackdesk/commit/7cf863e2ab120716fb23ee90907826a3d28be4d3))
* update design system ([0a7794e](https://github.com/EastSun5566/hackdesk/commit/0a7794e781d1af70c451427306c6086852694700))
* update UI components with improved styling and accessibility enhancements ([a6b9d19](https://github.com/EastSun5566/hackdesk/commit/a6b9d19c2cd56d1a9674bc38af1ea6ec3a0ff36e))
* upgrade eslint ([7c5cf26](https://github.com/EastSun5566/hackdesk/commit/7c5cf26007f2d0f7cca8b800a8b4021c964b00f2))
* upgrade vite ([830c9e5](https://github.com/EastSun5566/hackdesk/commit/830c9e5cc13bb2eb9cc4b1bc2918b1e97b85149b))


### Bug Fixes

* build tray ([d51fdf8](https://github.com/EastSun5566/hackdesk/commit/d51fdf84ca0229e07ae6ed9fd92b931c8cf19ed6))
* Convert all PNG icons to RGBA format for Tauri compatibility ([0980a8a](https://github.com/EastSun5566/hackdesk/commit/0980a8a31d38f486982b38fc96276db3d861531c))
* enhance url handling and validation in link opening functionality ([28426f1](https://github.com/EastSun5566/hackdesk/commit/28426f17eb27dc141e934a8ce743012e05158dba))
* fix build ([089a75c](https://github.com/EastSun5566/hackdesk/commit/089a75cdacae1a74840b95da4a0a7614246b25ac))
* improve permissions ([9cb1a70](https://github.com/EastSun5566/hackdesk/commit/9cb1a70679c6a0fd238945da5fec2de8a0713448))
* settings loading & improve ui ([bceb3b6](https://github.com/EastSun5566/hackdesk/commit/bceb3b61ed0849219aec98f51f97d08424f6b2d5))
* sync version ([125e334](https://github.com/EastSun5566/hackdesk/commit/125e3341a3df1acc96134ef823e30e56b7a26677))

### [0.0.7](https://github.com/EastSun5566/hackdesk/compare/v0.0.6...v0.0.7) (2023-11-17)


### Features

* add items to tray ([7818cb2](https://github.com/EastSun5566/hackdesk/commit/7818cb2692c484e683f29eae57bed77d34f4952b))
* add key to test build action ([4589c91](https://github.com/EastSun5566/hackdesk/commit/4589c91e02f40ce2f8030e4d6dadb5bfddf01359))
* add support for labeled and ready_for_review pull ([a0d1c6f](https://github.com/EastSun5566/hackdesk/commit/a0d1c6f6c0642d58b149c8a3fe58cbce0729933a))
* update deps ([e7c9c62](https://github.com/EastSun5566/hackdesk/commit/e7c9c62f12627e6dde01e3d60d4da8d7294c077c))
* update Tauri action and latest release JSON ([c9f28d7](https://github.com/EastSun5566/hackdesk/commit/c9f28d7dd4769fc667f0a0a6e35ec07295e3f21b))
* use dynamic version form data loader ([328dbe5](https://github.com/EastSun5566/hackdesk/commit/328dbe5e976de015df11101157fcbd40859ddbac))


### Bug Fixes

* remove hide item ([88a592a](https://github.com/EastSun5566/hackdesk/commit/88a592a52d599b372f92e6e4b7f9920952d65587))

### [0.0.6](https://github.com/EastSun5566/hackdesk/compare/v0.0.5...v0.0.6) (2023-11-08)


### Features

* add system tray and menu ([adfcada](https://github.com/EastSun5566/hackdesk/commit/adfcada17fb021bbca272c3ee7a068818223d3ff))
* use menu register shortcut ([ee705b7](https://github.com/EastSun5566/hackdesk/commit/ee705b746271e5ebc21b81ab8277eda79a3b7d1e))

### [0.0.5](https://github.com/EastSun5566/hackdesk/compare/v0.0.4...v0.0.5) (2023-11-06)


### Features

* add theme ([c97375a](https://github.com/EastSun5566/hackdesk/commit/c97375ae035027751ad19944eaf226597eef18b1))
* change cmd `redirect` to `run_script` ([31f28b2](https://github.com/EastSun5566/hackdesk/commit/31f28b28803f1d4456e4a8fbe5f1e1000e87a1ee))

### [0.0.4](https://github.com/EastSun5566/hackdesk/compare/v0.0.3...v0.0.4) (2023-11-05)

### [0.0.3](https://github.com/EastSun5566/hackdesk/compare/v0.0.2...v0.0.3) (2023-11-05)

### [0.0.2](https://github.com/EastSun5566/hackdesk/compare/v0.0.1...v0.0.2) (2023-11-05)

### 0.0.1 (2023-11-04)


### Features

* add `open_link` command ([7f81aba](https://github.com/EastSun5566/hackdesk/commit/7f81aba7ece4081b572a439bc35d78669a46a657))
* add `tauri-plugin-window-state` to persist window sizes and positions ([75a0703](https://github.com/EastSun5566/hackdesk/commit/75a07034f3ec9d857b5b372d3335e6a0dada3397))
* add basic navigate commands ([85f94ba](https://github.com/EastSun5566/hackdesk/commit/85f94ba23cd77e8fbc94a831e026b15c57bf8d4d))
* add command palette page ([4dc7eab](https://github.com/EastSun5566/hackdesk/commit/4dc7eabb4370da1d5a67c788148888ad914e98f4))
* add command palette shortcut ([055ba92](https://github.com/EastSun5566/hackdesk/commit/055ba92b0f750f294d616bebec6a690429097366))
* add icons ([aa4127f](https://github.com/EastSun5566/hackdesk/commit/aa4127f39ef92a5c66a236037c59ef6f36f05e6d))
* add settings page ([bd850db](https://github.com/EastSun5566/hackdesk/commit/bd850dbc1fdc54376416681d0530fa5d4fdb93da))
* allow external link can be open on broswer ([be9883d](https://github.com/EastSun5566/hackdesk/commit/be9883da777f68051d3e1723fdb1db88b5ce0d61))
* implement new command palette page ([f24f465](https://github.com/EastSun5566/hackdesk/commit/f24f4652115b8f691e779aa2f604fc461bac0e58))
* init command palette logic ([293853f](https://github.com/EastSun5566/hackdesk/commit/293853fa2d46f363ab10cbf27dc604b6f91992ea))
* let win can be transparent ([9c801d0](https://github.com/EastSun5566/hackdesk/commit/9c801d0812167f83023e749965cc2994e9597d1a))
* restructure app & add custom config ([74a3ac8](https://github.com/EastSun5566/hackdesk/commit/74a3ac8d939958f575c969627da46246255a98a5))
* tweak allowlist ([7f4cdd4](https://github.com/EastSun5566/hackdesk/commit/7f4cdd402e7663ce49d93a39caef03781c8302e6))
* use `settings.json` instead ([29ec1b5](https://github.com/EastSun5566/hackdesk/commit/29ec1b577677a5746c438280280f9e7e9255704d))
* use setup hook to init window ([db1baa8](https://github.com/EastSun5566/hackdesk/commit/db1baa852470658af56b64b6363dbba8597113dd))


### Bug Fixes

* add `macOSPrivateApi` to tauri config ([1dda712](https://github.com/EastSun5566/hackdesk/commit/1dda712a699b49d212d6166cb98617beadd324a2))
* add settings window ([a8880ef](https://github.com/EastSun5566/hackdesk/commit/a8880efba73c8dd4e6e4ba055667b80dc16dc87e))
* keydown event should add on window level ([e461f12](https://github.com/EastSun5566/hackdesk/commit/e461f121a9b49a8bdf6af4834ae5c0d6f4b1bef3))
* move logo out from public ([6a096cd](https://github.com/EastSun5566/hackdesk/commit/6a096cd0f053690a09e9f9d411f59e117d90853f))
* prevent init script run multiple times ([2e6ab53](https://github.com/EastSun5566/hackdesk/commit/2e6ab53159453fdc1c2bf7415354096df0ee2601))
* prevent shortcut fired even not focused main window ([5f1b762](https://github.com/EastSun5566/hackdesk/commit/5f1b7624164dabd392dc71624c01c9d52afd0e67))
