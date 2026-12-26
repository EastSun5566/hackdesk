# RFC 0001: A small core and plugins

- Status: Draft
- Created: 2026-12-21
- Discussion: [#314](https://github.com/EastSun5566/hackdesk/issues/314), [#319](https://github.com/EastSun5566/hackdesk/issues/319)

## Summary

HackDesk becomes a small core that hosts plugins. Everything people see is a plugin, written against one public API,
whether it ships with HackDesk or not: the note editor, the slides view, the HackMD and Local Vault workspaces, the
sidebar's file tree, the command palette, Quick Hack and the AI features.

A plugin is a folder with a `plugin.json` and one or two TypeScript files. People and agents make one, check it and load
it into the running app in seconds with the `hackdesk` command, and every command a plugin adds is also a tool agents can
call.

This RFC is not bound to today's code. Where the current structure gets in the way, we rewrite that part, as long as
users keep every feature they have.

## Why

- HackDesk calls itself "a hackable HackMD desktop application", but today the only thing to hack is settings. Adding a
  command, a view, a menu item or a setting means editing closed types and `switch` statements in several places
  ([#314 gap analysis](https://github.com/EastSun5566/hackdesk/issues/314)).
- We want several views of one note (source, live preview, slides, a board, an outline), and we may replace the editor.
  That only works if no feature depends on the editor's internals.
- People increasingly ask an agent to change their tools. HackDesk already lets agents read notes and propose edits
  (Settings → AI → Agent access). The missing step is letting an agent add a feature.
- If built-in features go through the same API as third-party plugins, the API has to be good, and the core stays small.

## Goals

1. A small core whose job is to run plugins safely. Everything else is a plugin.
2. One API for built-in and third-party plugins.
3. Several views of one document, each with its own plugin. The editor is one of those views and can be replaced.
4. An agent can make, check, load and roll back a plugin, and gets errors as `file:line:column`.
5. Simple enough to learn from one page: a useful plugin fits in about 20 lines.

## Non-goals (for v1)

- Compatibility with Obsidian's plugin API (#314). It assumes an in-process Node environment and a separate HTML reading
  view. We take ideas from Obsidian, not its API.
- Enforced sandboxing of plugin code. v1 plugins are trusted code; see [Trust](#trust).
- A plugin store. v1 loads plugins from folders; npm and git sources come later.
- New Markdown syntax. See [HackMD compatibility](#hackmd-compatibility).
- Views of binary files (PDF, images, media) and file management. The resource model leaves room for them; a later RFC
  designs them.
- Plugins outside the desktop app. `main.ts` may use Node, so v1 plugins run only in HackDesk's desktop app.

## Principles

These come from looking at VS Code, Obsidian, Raycast, Figma, Logseq, Zed, SilverBullet and pi
([`earendil-works/pi`](https://github.com/earendil-works/pi): its coding agent's extensions and Pi Roam's plugins).

1. **Everything is a plugin.** The core has no feature a user would name.
2. **Declare first, run later.** A plugin's commands, views, settings, keys and permissions are in `plugin.json`, so
   HackDesk can list them, check them and show them without running the plugin's code. Code loads only when it is needed.
3. **A plugin owns what it registers.** Everything a plugin adds goes away when it is turned off or reloaded. Nothing
   needs manual cleanup.
4. **Markdown text is the truth.** A document is its text. Views show it and change it through edits; none of them keeps
   its own copy of the content.
5. **A small, versioned API.** Every public name is a promise. New API starts as *proposed*, which only built-in plugins
   and development builds can use, and becomes part of `v1` once two plugins have used it.
6. **Agents use what people use.** A plugin's command is a palette entry, a key binding target and an agent tool at the same time.

## Words

| Word | Meaning |
| --- | --- |
| **Core** | The part of HackDesk that is not a plugin: processes, windows, security, the plugin loader, documents, commands, settings and the window layout. |
| **Plugin** | A folder with a `plugin.json`, and optionally `main.ts` and `ui.tsx`. "Extension" stays CodeMirror's word for its own extensions. |
| **Resource** | Anything with a URI and a MIME type: `hackmd://note/<id>`, `vault://<vault>/<path>`, `draft://<id>`. Most are Markdown notes, but a resource can be any file. |
| **Provider** | What keeps the notes of one URI scheme: HackMD, the Local Vault or a plugin. It lists, reads and writes them, and may create, move and delete them. |
| **Document** | A text resource opened for editing: its text, version and unsaved state, kept by the core. |
| **View** | A way to show and edit a document, such as the editor, slides or a board. A tab is a document shown in one view. |
| **Command** | An id, a title, optional arguments (a JSON Schema) and a handler. |
| **Slot** | A named place in the window where plugins add UI, such as `sidebar` or `statusLine`. |

## Architecture

```text
┌──────────────────────── main process: core ────────────────────────┐
│ windows · IPC and its validation · URL policy · secrets            │
│ plugin loader · documents (the text authority) · commands          │
│ settings · storage · updater · agent bridge                        │
└───────────────┬────────────────────────────────┬───────────────────┘
                │                                │
┌───────────────▼──────────────┐   ┌─────────────▼─────────────────────┐
│ plugin host (utilityProcess) │   │ each window (renderer)            │
│ every plugin's main.ts       │   │ core shell: layout, tabs, slots   │
│ Node APIs, providers,        │   │ every plugin's ui.tsx: views,     │
│ command handlers, events     │   │ slot components, fence renderers  │
└──────────────────────────────┘   └───────────────────────────────────┘
```

- **`main.ts`** runs once, in a separate Node process (Electron's `utilityProcess`), which is there only while a plugin
  needs it. Each plugin has a thread of its own there, so one that throws or blocks stops neither HackDesk nor the other
  plugins. This is where providers, file and network access, and work that goes on without a window live.
- **`ui.tsx`** runs in every window. This is where views, slot components and fence renderers live.
- The two sides share `hd.settings` and `hd.storage`, and call each other through commands. There is no other channel.
- HackMD and the Local Vault are built-in plugins like the others, but the main process runs their providers itself. The
  host is shared, so a plugin that runs out of memory takes it down, and saving a note must not stop with it.
- A plugin can have either file or both. A plugin that only adds a theme or key bindings has neither: its `plugin.json`
  is enough.

### Documents

The core keeps one authoritative copy of each open document's text, with a version number. Views keep a local copy and
send edits. This follows the model of `@codemirror/collab`:

1. A view applies an edit locally at once, so typing never waits for another process.
2. It sends the edit to the core with the version it was based on.
3. The core maps the edit over any changes it hasn't seen, applies it, increases the version and sends the change to
   every other view of the document, in every window, and to plugins that listen.

```ts
const doc = await hd.documents.open("vault://notes/plan.md");
doc.text;     // string
await doc.edit([{ from: 0, to: 0, insert: "# Plan\n" }]);
```

`edit` takes positions in `doc.text`, for every edit in the list. A view that was drawn before someone else's change still
edits the right place, because the core moves its edit over that change.

Each view undoes its own edits, so ⌘Z never takes back what someone typed in another pane. The editor has its own
history; for every other view the core keeps one, handles the keys and leaves alone what has changed since. That history
stays while a tab shows the note, so going to the editor and back doesn't lose it.

Saving belongs to the core: it asks the resource's provider to write the text and owns the "unsaved changes" state,
autosave and conflict handling. A view never writes a resource itself.

`main.ts` can edit a note that no window shows. When the note has unsaved changes, the edit joins them. Otherwise the
core saves it at once, so a plugin that edits many notes leaves nothing for the user to save.

A plugin's provider answers with little, and HackDesk checks it and fills in the rest:

```ts
// plugin.json: "contributes": { "providers": [{ "scheme": "gist", "title": "GitHub Gist" }] }
hd.providers.register("gist", {
  list: async () => ({ notes: [{ id: "abc", title: "Todo" }] }),
  read: async (id) => ({ title, text, revision }),
  write: async (id, { title, text, revision }) => ({ revision: next }), // null when the note has changed since
});
```

It knows its notes by id, and HackDesk makes their URIs: `gist://note/abc`. The scheme is in `plugin.json`, so the plugin
needn't run until one of its notes is asked for. A provider that fails, ends or takes 30 seconds fails that one request,
and unsaved text stays. When two plugins have one scheme, the first that was turned on keeps it.

A provider never writes over a change it wasn't told of. Each write comes with the text it is based on and that copy's
`revision`, which only the provider reads: HackMD uses the note's ETag, the Local Vault a hash of the file. For a plugin
without revisions, HackDesk reads the note first and compares the text.

The main process does the saving, for every window. A note is saved once at a time, so a slow save can't put an
older text over a newer one. The text is read when the save's turn comes, right after `onWillSave` ran. A window can
close before its save is done, and quitting waits for it, up to ten seconds.

`onWillSave` gets the note and returns edits, so what comes too late can be left out whole. A plugin can't stop a save:
it waits two seconds for all plugins together, and goes on without one that fails. After three saves in a row, HackDesk
stops asking that plugin and says so on the Plugins page.

The same model covers two windows showing one note, and leaves room for HackMD's real-time collaboration later. The main
process keeps a note's text only while it has unsaved changes. From the first edit until the note is saved, discarded or
its last tab closed, each window sends its edits there and gets the others'. A window undoes only its own edits.

The main process also writes that text to disk, one file for each note, at most half a second after it was typed. So it
is there after a crash, and after a window with it closed. Windows store only their tabs. Unsaved text that has no tab
gets one when its workspace opens.

### Workspaces

A workspace is a list of notes and folders that a provider gives: My Workspace, a team, a Local Vault folder. The sidebar
shows every one in the same tree, which the core owns with its search, drag and drop, renaming and keys. So a provider
draws nothing, and what it can't do, such as moving a note, isn't offered. The window asks what a workspace can do, never
which one it is. A provider lists what it has besides notes and folders, such as `history`, `versions` or `sharing`. The
list is data, so the window needn't wait for the provider to run.

The provider gives the notes and the folders separately, so the window shows whichever comes first. The folders come in
the order to show them in, so the window needn't know how that order is kept.

The window asks the provider for each change, such as "move this folder here", and never sends a whole list it made. So
a change someone else made meanwhile stays. Until the provider is done, the window shows the list it has with the change
in it. A change that fails just stops showing.

When notes or folders change, the main process tells every window: it sends the note as it is now, or says which lists to
read again. What makes a change needn't know who shows it.

### Views and tabs

A tab is `{ uri, view, state }`. `state` is the view's own JSON (scroll position, selection, folded sections), saved with
the layout. It is kept for each view, so going to the editor and back returns to the same place.

A view declares which resources it can show, by language, file extension or MIME type:

```json
{ "views": [{ "id": "acme.board.board", "title": "Board", "match": { "language": "markdown" } }] }
```

`match` also takes `"extensions": ["csv"]` and `"mimeTypes": ["text/csv"]`. v1 views show text documents only; matching
by extension and MIME type is there so views of other files can come later without changing the manifest.

HackDesk gives every view a command, "Show Board", which shows the active note in it or goes back to the editor. A view
with `"noteType": "slide"` also gets a button in the header of notes with `type: slide`, and one with `"noteType": "any"`
in the header of every note.

When a note opens, its view is chosen in this order:

1. The view the user picked for this note.
2. The view the user picked for its folder.
3. The default editor, `hackdesk.editor`. A `type: slide` note opens here, too: most opens are to write.

When several plugins' views match and the user hasn't picked one, HackDesk asks once and remembers the answer. The plugin
loaded last never wins silently.

If a tab's view is no longer available because its plugin was turned off, the tab opens in the default editor and keeps
its `view` value, so the original view returns when the plugin does.

HackDesk never writes a new front-matter key to remember a view. Notes are shared through HackMD, and other people would
see the change.

## A plugin

```text
word-count/
  plugin.json
  main.ts         runs in the plugin host; a plugin has this, ui.tsx or both
  ui.tsx          runs in each window
  README.md       what it does, for people and agents
```

```json
{
  "id": "acme.word-count",
  "version": "0.1.0",
  "api": "1",
  "title": "Word count",
  "description": "Counts the words in the active note.",
  "contributes": {
    "commands": [{ "id": "acme.word-count.show", "title": "Show word count" }],
    "slots": [{ "slot": "statusLine", "id": "acme.word-count.status", "title": "Word count" }],
    "settings": {
      "ignoreCode": { "type": "boolean", "default": true, "title": "Ignore code blocks" }
    },
    "keybindings": [{ "command": "acme.word-count.show", "key": "mod+shift+w" }]
  },
  "permissions": ["background", "notes.read"]
}
```

```ts
// main.ts
import { definePlugin } from "@hackdesk/plugin/main";

export default definePlugin((hd) => {
  hd.commands.handle("acme.word-count.show", async ({ uri }) => {
    const doc = await hd.documents.open(uri);
    hd.ui.notify(`${countWords(doc.text, hd.settings.get("ignoreCode"))} words`);
  });
});
```

```tsx
// ui.tsx
import { definePlugin, useActiveDocument } from "@hackdesk/plugin/ui";

export default definePlugin((hd) => {
  hd.slots.register("acme.word-count.status", () => {
    const doc = useActiveDocument();
    return doc ? <span>{countWords(doc.text, true)} words</span> : null;
  });
});
```

### Ids

A plugin id is `<publisher>.<name>`, in lowercase kebab-case parts (`acme.word-count`). Everything the plugin declares is
named `<plugin id>.<name>`. `hackdesk.` is reserved for built-in plugins.

## API v1

This is the whole list. Anything not here is not public.

What `plugin.json` declares under `contributes.<kind>`, the code gives with `hd.<kind>.register(id, …)`: `views`, `slots`,
`fences` and `providers`. Commands have `handle` instead, as another plugin can run them.

| API | Where | What |
| --- | --- | --- |
| `hd.commands` | both | `handle(id, (args, { signal, progress }) => …)` for commands in `plugin.json`; `run(id, args, { signal, onProgress })` for any command. |
| `hd.documents` | both | `open(uri)`: a note's `uri`, `title` and `text`. In `ui.tsx`, `active()` and `onDidChange` for it. In `main.ts`, `onWillSave` (may return edits) and `onDidSave`, and `edit()` on an opened note. |
| `hd.notes` | both | `list()`, the notes of the workspace on screen; `recent()`; `search(query)` in their text; `backlinks(uri)`; `show(uri, { reveal })` in a tab, and in the sidebar; `onDidChange` for the lists. |
| `hd.folders` | ui | `list()`, the folders of the workspace on screen; `active()`, the one selected in the sidebar; `show(id)` there; `onDidChange` for both. |
| `hd.providers` | main | `register(scheme, provider)` for a provider in `plugin.json`. `list`, `read` and `write` are required, as the editor has no read-only mode yet. `create`, `delete`, `moveNote` and those for folders are optional, and the UI offers only what the provider has. Text only: files such as PDFs come later. |
| `hd.views` | ui | `register(viewId, Component)`; a view gets its document, which can also `reveal(position)` in the note's editor, its saved `state` and `setState`. |
| `hd.slots` | ui | `register(slotEntryId, Component)` for slot entries in `plugin.json`. |
| `hd.fences` | ui | `register(language, render)` for fences in `plugin.json`: a code fence shown as a widget in every view that renders Markdown. |
| `hd.ui` | both | `notify` (a system notification while HackDesk isn't in front), `confirm`, `pick` (a list to choose from), `input`. |
| `hd.settings` | both | `get(key)`, `onDidChange`, for the plugin's own settings. |
| `hd.storage` | both | JSON values that belong to the plugin and survive restarts and reloads. |
| `hd.secrets` | main | `get` for the plugin's own secrets: settings of the type `secret`, which the user fills in on the Plugins page. HackDesk keeps them encrypted with the system keyring. No window gets them, and it never reaches another plugin's secrets or the core's. |
| `hd.plugins` | both | `get(id)`: what another plugin offers. The plugin must be listed in `requires`. |
| `hd.onStop` | both | `onStop(callback)`: when the plugin is turned off or reloaded, for what `hd` doesn't take away itself, such as a timer. |
| `hd.events` | both | `on(name, handler)` for core events: `window.focus`, `tab.open`, `tab.close`, `app.quit`. |

`hd.ui.pick({ title, items })` searches a list of items itself. With `items: (query) => …` the plugin decides what to
show for each query; the command palette and Quick Open work that way. It resolves to the item, or null when the user closes the list.
With `back: { label, run }`, Escape runs something instead, such as showing the list this one was opened from.

The module also exports `splitFrontMatter(text)`, `fuzzySearch(items, query, texts)` and, for many queries on one list,
`createFuzzySearch(items, texts)`, so plugins read front matter and rank matches the way HackDesk does.

`ui.tsx` imports React and the core's small set of UI components (`@hackdesk/plugin/ui`) from the app. A plugin never
bundles its own React, so it renders with the app's theme and doesn't break hooks.

### Plugins that build on other plugins

The core API knows nothing about CodeMirror, the HackMD API or any one view. Plugins that need those use the API of the
plugin that provides them:

```ts
// plugin.json: "requires": ["hackdesk.editor"]
const editor = hd.plugins.get<EditorApi>("hackdesk.editor");
editor.addExtension(myCodeMirrorExtension);
```

A plugin that offers something returns a function from the one it gives `definePlugin`. HackDesk calls it for each plugin
that asks, so the offer can be undone when that plugin goes:

```ts
export default definePlugin((hd) => (user) => ({
  addExtension(extension) {
    const takeOut = addToEveryEditor(extension);
    user.onStop(takeOut);
    return takeOut;
  },
}));
```

HackDesk starts a required plugin before the plugins that need it. When it is reloaded they start again, and when it goes
they are turned off.

This keeps the core small, and makes dependencies visible: if the editor is replaced, HackDesk says which plugins needed
the old one instead of letting them break.

### Slots

v1 slots:

| Slot | Where |
| --- | --- |
| `sidebar` | A panel in the sidebar, with a title and an icon. The file trees of HackMD and Local Vault are entries here. |
| `details` | A section in Note Details, the panel beside the note. Its title is one of the buttons at the top. |
| `statusLine` | An item at the end of the status line, the line at the bottom of the window. It can name a command, which a click runs. |
| `titleBar` | An item in the window's title bar. |
| `settings` | A custom page in Settings, for settings the generated form can't show. |
| `menu.note`, `menu.tab`, `menu.editor` | A command in the note, tab or editor context menu. These take a command and a `when` condition, not a component. |
| `menu.tray` | A command in the menu of HackDesk's tray icon, or menu bar icon on macOS. One that `main.ts` handles needs no window. |

A `details` section's component gets the note's `uri` and `setCount(n)`, which shows a number after the title, as in
"Backlinks (3)". Every slot entry with a component has a `title`; when a plugin fails to start or draw, HackDesk says
so in the entry's place and the rest of the window keeps working.

### Fences

```json
{ "contributes": { "fences": [{ "language": "chart", "title": "Chart" }] } }
```

`render({ text, info, display }, element)` draws in a DOM element, so any view can show it, with or without React. The
languages are in `plugin.json` so that a view knows which fences to draw before it runs any plugin's code. `math` also
shows `$x$`, with `display: false`, and `$$`. A language belongs to one plugin.

### Commands and `when`

```json
{
  "commands": [{
    "id": "acme.board.add-card",
    "title": "Add card",
    "args": { "type": "object", "properties": { "column": { "type": "string" } } },
    "when": "view == 'acme.board.board'"
  }]
}
```

`when` is a small expression over context keys: `note` (a saved note is selected), `view`, `scheme` (the active
resource's URI scheme), `focus` (`editor`, `sidebar`, `palette`) and `platform`. Plugins can't define new context keys in v1. A command whose `when` doesn't hold
stays listed, dimmed, with the reason. Until something needs more, `"note"` is the only expression HackDesk accepts, and `"editor"` from built-in plugins.

A command can also have a `description` and `keywords`, which the palette and Settings search, and an `icon` from a
short list HackDesk keeps. `"category": "navigation"` lists it with those shortcuts in Settings. Built-in plugins' commands are in the same list as HackDesk's own: the menus, the leader menu,
the palette and the shortcuts in Settings show both alike. HackDesk decides which of them its menus hold.

`args` is the part of JSON Schema that a command line can give: text, numbers and booleans by name, nothing nested. A
command with a `required` argument is for agents and other plugins only, as the palette, keys and menus can't give it.

`effect` says what the command does at most: `read`, `view`, `edit`, `save` or `confirm`, as RFC 0002 describes them. It
decides whether an agent may run the command. Without it, that is `edit`.

A plugin's command goes to the handler in `ui.tsx`, or else to the one in `main.ts`.

A command that takes a while can report before it is done, with `progress`, and hears through `signal` that nobody waits
for it any more, such as when the window that ran it has closed. Whoever runs it gets the reports with `onProgress`, and
cancels it with a `signal` of its own. A command that `main.ts` runs in a window does neither.

Commands run without a window too: the agent bridge, the `hackdesk` command and, later, schedules call them. A handler in
`main.ts` must not assume a window is open; with none, `hd.ui.confirm`, `pick` and `input` fail at once with an error
that says so, instead of waiting.

### Keys

Plugins bind keys only in `plugin.json` (`contributes.keybindings`, with an optional `when`), never by listening for key
events themselves. Every key goes through the core, which already ignores keys an input method is composing
(`Process` on Linux, `isComposing` on macOS), so typing Zhuyin or Pinyin never sets off a plugin's shortcut. When two
commands want the same key by default, the first one has it: HackDesk's own, then the built-in plugins', then the
others'. The second one has no key until the user gives it one in Settings; the user's own bindings always win.

Settings declared in `plugin.json` (a switch, a number, a text or a choice, each with a title and a default) appear in Settings and its search with no
UI code. Shortcuts the user assigns to a command that no longer exists are kept and ignored, not treated as an error.

### Themes

A theme is a `plugin.json` that contributes a file of token values:

```json
{ "contributes": { "themes": [{ "id": "acme.dusk", "title": "Dusk", "mode": "dark", "path": "dusk.json" }] } }
```

The token names (`--text-*`, `--background-*`, `--code-*`) become public API with this RFC.

## Built-in plugins

The core:

- processes and windows, IPC and its validation, the URL policy, the renderer protocol and CSP
- the plugin loader, the plugin host, reload and safe mode
- documents, commands and key bindings, settings, storage and secrets
- signing in to HackMD: its accounts, teams and tokens
- the window shell: panes, tabs, slots and theme tokens
- the UI for what a provider can have: Note Details, versions, comments, sharing and the trash. A note shows what its
  provider has, so every provider gets the same UI.
- the updater and the agent bridge
- the tray icon, with Show HackDesk and Quit. With every window closed it is the way back on Windows and Linux, so it must
  not go away with a plugin. Plugins add commands to its menu.

Everything else is a built-in plugin in `plugins/` in this repository, using only the public API and proposed API:

| Plugin | Contributes |
| --- | --- |
| `hackdesk.editor` | The live-preview Markdown editor view (CodeMirror today), editor modes, and `addExtension` for other plugins. |
| `hackdesk.markdown` | Fence renderers: math, Mermaid, CSV preview. |
| `hackdesk.slides` | The slides view, with a button on `type: slide` notes. |
| `hackdesk.outline` | The outline view: a note's headings, to jump to a section or move it. A button on every note. |
| `hackdesk.hackmd` | `hackmd://` provider, with its folders, comments, versions, sharing, history and trash. |
| `hackdesk.vault` | `vault://` provider, its folders, attachments, trash. |
| `hackdesk.search` | Quick Open. The note index stays in the core, which gives it to every plugin as `hd.notes`. |
| `hackdesk.backlinks` | The Backlinks section in Note Details. |
| `hackdesk.palette` | The command palette and the leader menu. |
| `hackdesk.ai`, `hackdesk.dictation` | AI actions and dictation. |
| `hackdesk.quick-hack` | Quick Hack. |
| `hackdesk.export` | The Export Note as Markdown command. |

The user can turn off `hackdesk.ai`: its commands leave the menus, too, and what it stored stays.

When a built-in plugin needs something the API doesn't have, we add proposed API rather than reach into the core.

`hackdesk.hackmd` needs one, because the core keeps the HackMD tokens:

| Proposed API | Where | What |
| --- | --- | --- |
| `hd.proposed.hackmd` | main | `request(path, { method, body, ifNoneMatch, signal })` sends a request to the HackMD API as the signed-in account: the core adds the token, accepts only a path on the HackMD API, and returns `{ status, etag, data }`. `cache` keeps the account's notes and lists for when HackMD can't be reached. |
| `hd.proposed.providers` | main | `registerNotes(scheme, provider)` for notes in the workspaces of an account, with all a note can have: versions, comments, sharing, history and trash. It returns `changed(change)` to tell of each change the provider makes. |

`hackdesk.hackmd` gets this API in every build, releases included. No other plugin gets it, not even in a development
build, and it won't become v1 API. Other plugins use what `hackdesk.hackmd` exports through `hd.plugins.get`:
operations on notes, folders and teams, not `request`.

`hackdesk.editor`, `hackdesk.palette` and `hackdesk.export` need these:

| Proposed API | Where | What |
| --- | --- | --- |
| `hd.proposed.editors` | ui | `register(editorId, Component)` for an editor in `plugin.json`. An editor is a view that HackDesk also drives, for find, comments and image uploads, and that has more to ask of it: the mode, the theme, the note's document as changes. It gets that as one object, `host`. |
| `hd.proposed.commands` | ui | `list()` returns everything the window can do now: HackDesk's commands and the plugins', each with its title, keys and, when it can't run, why. |
| `hd.proposed.files` | ui | `save({ name, text, filters })` asks where to save a text file, writes it, and returns its path, or null when the user cancels. |

`hackdesk.ai` runs the AI tools on the user's computer, such as Claude Code and Codex. An answer comes word by word, and
the user may not wait for its end, which `hd.commands` of v1 is for. It also needs these:

| Proposed API | Where | What |
| --- | --- | --- |
| `hd.proposed.app` | main | HackDesk's `version`, whether it is a development build, its `dataFolder`, and `findHelper(name)` for a program that comes with it on macOS. |
| `hd.proposed.settings` | ui | `register(slotEntryId, { component, reset })` for a `settings` slot entry, whose `page` is the page of Settings it is on. The component gets `active`, as it is there while the page is hidden, so that the search of Settings finds what it has. The page's Reset runs `reset`. |
| `"when": "editor"` | `plugin.json` | For a command that works on the text in the editor, drafts included. HackDesk puts the focus in the editor before the command runs, in place of a view that shows the note. Without a note, the command is dimmed. |
| `@hackdesk/plugin/ui/proposed` | ui | HackDesk's own components, such as buttons, dialogs and the sections of a Settings page. |
| `hd.storage` | main | The same as in v1. For a built-in plugin it is ready once a command runs, as its `main.ts` starts before HackDesk reads what plugins keep. |

The ⌘K menu and the preview of an answer are a CodeMirror extension, which it gives to `hackdesk.editor` with
`addExtension`. Another editor would have its own way to add to it.

Its settings were `ai` in `settings.json`. They are copied to what the plugin stores the first time, and the old ones
stay for an older HackDesk.

Its command `hackdesk.ai.ask` asks a provider the user has turned on, always with the provider's own tools off. Like
every command, it is there for other plugins and for agents too.

`hackdesk.vault` needs these. Which folders there are is a setting, so that stays in the core:

| Proposed API | Where | What |
| --- | --- | --- |
| `hd.proposed.providers` | main | `register(scheme, provider)` for a provider with several workspaces. Every change it makes returns what the workspace holds then, so the core reads nothing twice, and it returns `changed(lists)` to tell of changes other programs made. It also gives many notes at once for search, a note's images, and shows a note in the file manager. |
| `hd.proposed.folders` | main | `list()` returns the folders in Settings, the open one first. |
| `hd.proposed.files` | main | `trash(path)`, `show(path)` and `open(path)`: the system's trash and file manager. |
| `hd.proposed.log` | main | Writes to HackDesk's log. |

## Loading and reloading

- **Where plugins come from:** built-in plugins, then the user's folder, `~/.hackdesk/plugins/<id>/` (beside the agent
  bridge's `~/.hackdesk/agent-bridge.json`). A user plugin with a built-in plugin's id is refused.
- **Startup:** HackDesk reads every `plugin.json`, then runs plugin code only when it is needed: when one of the plugin's
  commands runs, its view opens, its slot is shown, or its provider's scheme is used. `"activation": ["startup"]` runs
  code at startup, for the few plugins that need it.
- **Building:** HackDesk bundles a plugin with esbuild, which it ships (about 11 MB), and treats `@hackdesk/plugin`, React and the editor's packages as
  provided by the app. Packages a plugin depends on are the plugin's to install (`npm install` in its folder); HackDesk
  never runs npm.
- **Reload:** `hackdesk plugin apply` or the Reload button on the Plugins page builds the plugin, removes everything the
  old version registered, and loads the new one. HackDesk doesn't watch the files, so a half-written plugin never runs.
  Open views of the plugin mount again with their saved state. Documents and unsaved text are not touched. When the new
  version doesn't build, the old one stays.
- **What runs is the build:** HackDesk keeps each plugin's build in `~/.hackdesk/plugin-builds` and runs that after a
  restart, too, so changed files run only after a reload. `~/.hackdesk/plugins.json` says which plugins are on and what
  the user allowed each one. When a plugin's folder goes away and comes back, HackDesk asks again.
- **Failure:** a plugin that fails to load or start is listed with its error on the Plugins page, and what it declares says
  so in its place. Other plugins keep working. `hackdesk --safe-mode` starts with built-in plugins only, and so does the
  next start after HackDesk crashed or hung while plugins were starting.
- **Off and removed:** a plugin that is turned off keeps its settings, storage and secrets, so turning it on again
  restores it. Removing a plugin moves them to the Trash with it.

## Agents

The `hackdesk` command gets a `plugin` group, and the skill HackDesk installs for coding agents documents it:

```text
hackdesk plugin new <id>                    make a small plugin to start from (--with main: one that works without a window)
hackdesk plugin check <id>                  check plugin.json and types without running anything
hackdesk plugin apply <id>                  check, build, reload and start; print each error as file:line:column
hackdesk plugin list | on <id> | off <id>   list plugins, turn one on or off
hackdesk plugin remove <id>                 move a plugin and its data to the Trash
hackdesk plugin docs                        the guide to writing plugins
hackdesk plugin logs <id>                   what the plugin wrote to its console, and its errors
hackdesk plugin rollback <id>               go back to the version before the last change; also a button
```

The command only passes these on to the open HackDesk, through the agent bridge, so they need Agent access.

An example:

```text
user:  When I save a note, update `updated:` in its front matter.
agent: hackdesk plugin new me.auto-updated --with main
       (writes main.ts: hd.documents.onWillSave(...))
       hackdesk plugin apply me.auto-updated
         main.ts:7:18 Property 'frontMatter' does not exist on type 'Document'.
       (fixes it)
       hackdesk plugin apply me.auto-updated
         applied me.auto-updated 0.1.0
HackDesk: "Auto-update front matter" wants to change note text. Allow / Don't allow
```

Rules for this loop:

- The first `apply` of a plugin waits until the user allows it in HackDesk, and so does one that lists more permissions
  than they allowed. After that, the agent changes the plugin without asking. HackDesk says so when it asks.
- `apply` starts the plugin at once, so an error at its start reaches the agent, not just the next person to use it.
- HackDesk keeps the last five versions of a user plugin that worked, each with the plugin's files as they were, so
  `rollback` can go back more than once and people can see what an agent changed. These are plain folders: not everyone has Git, and a plugin's folder may be a
  repository of its own.
- A plugin logs with `console`, as code does anywhere. HackDesk adds the errors nobody caught, with their place in the
  plugin's files. It keeps the last lines in memory only: a plugin may log what is in a note.
- HackDesk ships the TypeScript compiler (about 27 MB), so an agent gets type errors on a machine without Node. Type
  errors stop `apply`, not the Reload button: a plugin's author may know better. The types, which are the API's
  reference, are in `~/.hackdesk/plugin-types`, for the author's editor as well.
- With Agent access on, `hackdesk commands` lists the commands of plugins, built-in or not, and `hackdesk run` runs them
  with arguments checked against their schema. [RFC 0002](0002-agent-access.md) says which ones agents may run, and how
  they use HackDesk's own commands.

## Trust

v1 plugins are trusted code, like VS Code extensions and pi's extensions. We say so plainly in the UI and the docs:
installing a plugin is like installing an app.

- **Permissions are disclosures in v1.** A plugin declares what it uses (`notes.read`, `notes.write`, `network`,
  `files`, `secrets`, `shell`, `background`), and HackDesk shows that before the plugin first runs and again when an
  update asks for more. A plugin with a `main.ts` has to declare `background`, or it isn't built. `ui.tsx` runs in the app's own page, and `main.ts` is Node, so v1 cannot enforce these limits, and we don't claim
  it does.
- **The API never hands out the HackMD token.** This holds for every plugin, built-in ones included. The core stores the
  tokens apart from `hd.secrets`, and adds one to each request `hackdesk.hackmd` makes through `hd.proposed.hackmd`.
  This keeps tokens out of plugin code, logs and storage. Like the permissions above, it is not a defence against a
  malicious plugin: `main.ts` is Node running as the user.
- **Note content never runs code.** No note, shared or local, can install or run a plugin. Installing takes an explicit
  action in Settings or the `hackdesk` command.
- **Later:** stronger isolation for plugins we don't trust, such as a process of its own under the system's sandbox, and
  widgets in sandboxed iframes using the MCP Apps format (`ui://` resources), which would also let HackDesk show the
  interfaces MCP servers provide.

## HackMD compatibility

The same notes open on hackmd.io, so plugins may change how a note looks in HackDesk, never what its text means:

- No new Markdown syntax. A fence renderer for a language HackMD doesn't know (`kanban`) is fine: on hackmd.io it shows
  as a code block.
- A view changes only the text the user changed. It never reformats the rest of the note (for example `*` lists into
  `-` lists), which would create changes nobody made in shared notes.
- HackMD's own syntax (image sizes, fence options, `type: slide`) means the same thing in every view.

## Versioning

- `@hackdesk/plugin` holds the types and `definePlugin`. `plugin.json` names the API version (`"api": "1"`).
- Within `v1`, nothing is removed or changed incompatibly. What is added makes the version `1.1`, and so on; a plugin that
  needs it says `"api": "1.1"`, so an older HackDesk asks for an update instead of calling a new field a mistake. The
  promise starts with HackDesk 2.0.0: names may still change in the betas before it.
- A breaking change is `v2`, and HackDesk keeps loading `v1` plugins for at least two minor releases after `v2` ships.
- The plugins in `scripts/fixtures/plugin-api-v1` use all of `v1` and never change after 2.0.0. CI checks their types and
  runs them, so a change that breaks the promise turns CI red.
- The editor's extension point (`@hackdesk/plugin/editor`) is outside the promise: it hands out CodeMirror itself, which
  HackDesk updates and may replace.
- Proposed API lives under `hd.proposed`. Only built-in plugins can use it. `hd.proposed.hackmd` is stricter: only
  `hackdesk.hackmd` gets it.

## Plan

Each step ships on its own and keeps every feature working. Before a feature moves into a plugin, it gets tests that
describe its current behaviour and fail when the behaviour is removed.

1. **Foundations.** `@hackdesk/plugin` types; resource URIs; the document service with versions and edits; the plugin
   loader for built-in plugins; commands defined in `plugin.json`.
2. **First built-in plugins.** Slots and views; move the palette and slides into plugins.
3. **The editor as a plugin.** Rewrite the editor around the document service as `hackdesk.editor`, with fence
   renderers in `hackdesk.markdown` and `addExtension` for other plugins. This is where a second view (an outline or a
   board) proves the model.
4. **User plugins and the agent loop.** In two phases:
   1. Plugins with a `ui.tsx`: plugins that come and go while HackDesk runs, the user plugin folder, the Plugins page,
      safe mode, `hackdesk plugin …`, rollback; then `hd.settings`, `hd.storage` and the `statusLine` slot.
   2. The plugin host, which runs `main.ts`: documents move to the main process, every command becomes an agent tool, and
      plugins can add to the tray's menu. We use the first phase for a while before settling the details of this one.
5. **Workspaces as providers.**
   1. The core opens and saves notes through one provider interface, then lists and changes workspaces through it. The
      window asks what a workspace can do.
   2. A note is named by its provider, workspace and id, with a migration for the tabs and unsaved text on the user's machine.
   3. `hd.providers`, tried with a third provider, GitHub gists, before the built-in ones move.
   4. `hackdesk.vault`, then `hackdesk.hackmd`, move to `plugins/`.
6. **v1.** Move proposed API that has settled into `v1`, write the plugin guide and examples, and start accepting
   outside plugins.

## Alternatives considered

- **Obsidian's API (#314).** Most of the value is the ecosystem, and its plugins depend on Node in the window, on
  Obsidian's internals and on an HTML reading view we don't have. We would carry those constraints forever.
- **Plugins in the window only, as in Obsidian.** Simpler, but a slow or crashing plugin freezes the window, and the
  window has no Node. The plugin host costs one process.
- **A process per plugin, as in Blast and Raycast's design.** Better isolation and the model to grow into for untrusted
  plugins, but it costs more than v1 needs. In Electron 44 on Linux, a plugin took about 30 MB as a process and 10 to
  15 MB as a thread in the shared one. A thread that throws, ends itself or never returns leaves the others alone; one that
  runs out of memory takes the process with it, and HackDesk starts that again.
- **WebAssembly, as in Zed.** Safe and fast, but harder for people and agents to write, and it leaves out the
  JavaScript ecosystem plugins need.
- **Pi Roam's whole model** (objects shared across hosts, people and roles). Built for a server many people use; HackDesk
  is one person's desktop app. We take its manifest, its registries, its apply loop and its docs for agents.

## Open questions

1. **Undo across views.** Undo is per view for now. After an edit in the outline, ⌘Z in the editor that replaces it in the
   same tab doesn't take that edit back, though going back to the outline does. One history per document would, and
   matches what people expect when they switch views; it fits better once documents live in the main process.
2. **The UI kit.** Which components does `@hackdesk/plugin/ui` export in v1? Few is easier to keep stable.
3. **Plugin sources.** When do npm and Git sources (`npm:`, `git:`, as in pi) come, and do they need a review step?
4. **Isolation.** How can `files` and `network` be enforced for `main.ts`? Node's permission model can't do it: in
   Electron 44, a `utilityProcess` started with `--permission` still read any file and started programs (tried on Linux).
5. **Windows paths.** `%USERPROFILE%\.hackdesk\plugins` to match the agent bridge, or the app data folder?
