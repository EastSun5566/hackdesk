# Built-in plugins

Each folder here is a plugin that ships with HackDesk, as [RFC 0001](../rfcs/0001-plugin-system.md) describes. The
folder is named after the plugin's id. A user's own plugins work the same way:
[Extend HackDesk with plugins](../docs/plugins.md) shows how to add one.

```text
plugins/
  hackdesk.example/
    plugin.json   what the plugin declares: its commands, their keys, its slots, its views, its fences, its editor
    ui.tsx        optional (or ui.ts): runs in each window when something the plugin declares is first used,
                  or as the window opens with "activation": ["startup"] in plugin.json
    main.ts       optional: runs in HackDesk's own process, as it starts
```

Add a new plugin to `src/core/built-in-manifests.ts`, too; that is how its commands and views reach the palette and the
shortcuts in Settings. To put one in a menu or the leader menu, list it in `src/lib/electron-menu-schema.ts` or
`src/lib/leader-keys.ts`. A command can have a `description`, `keywords`, an `icon` and `"when": "note"`,
which dims it while no saved note is selected (`src/core/plugin-manifest.ts` lists every field). A built-in plugin's
command can have `"when": "editor"` instead: it also takes a draft, and runs with the focus in the note's editor.

`src/pages/electron-home/plugins.ts` loads the code. [Write a HackDesk plugin](../docs/plugin-api.md) shows what a plugin
can add and how; it holds for built-in plugins, too, and ships with the app (`hackdesk plugin docs`). A built-in plugin
imports the types of another one from its folder, such as `../hackdesk.editor/api`.

`hackdesk.editor` is the editor notes open in. It gets all it needs of HackDesk through one object, `EditorHost`
(`src/core/editor-host.ts`), and HackDesk uses it through `Editor` (`src/core/editors.ts`), so another plugin can take its
place. This is proposed API, like all of `hd.proposed`: it may still change, so only built-in plugins can use it, from
`@hackdesk/plugin/proposed`.

`hackdesk.vault`, `hackdesk.hackmd`, `hackdesk.ai` and `hackdesk.dictation` have a `main.ts`, which
`electron/src/main/plugins/built-in-plugins.ts` runs, and which uses `@hackdesk/plugin/main/proposed` (`src/core/plugin-main-api-proposed.ts`):

- `hackdesk.vault` is the Local Vault: it reads, writes and watches the files. HackDesk asks it for notes through the
  `WorkspaceProvider` there, also for search, agents and images. Which folders there are is a setting, so that stays in
  HackDesk.
- `hackdesk.hackmd` has the notes on HackMD, as a `NoteProvider`. HackDesk signs in and keeps the token
  (`electron/src/main/hackmd/`). The plugin asks HackMD through `hd.proposed.hackmd`, which adds the token and which no
  other plugin gets.
- `hackdesk.ai` finds and runs the AI tools on this computer, and has its settings on the AI page. Its `ui.tsx`
  adds the ⌘K menu and the preview of an answer to every editor, through `addExtension` of `hackdesk.editor`. Its command
  `hackdesk.ai.ask` asks one that is on there. HackDesk doesn't log a command that fails, as what a tool prints can name
  the user's account: a plugin logs what it wants with `hd.proposed.log`.
- `hackdesk.dictation` records with `hd.proposed.microphone`, and recognizes the speech in a program of its own. Its
  `ui.tsx` shows in the editor what is heard.

`@hackdesk/plugin`, `@hackdesk/plugin/proposed`, `@hackdesk/plugin/main/proposed` and `@hackdesk/plugin/ui/proposed`
(HackDesk's own components, such as buttons and dialogs) are the only parts of HackDesk a built-in plugin may import; a
lint rule refuses the rest. The first is `src/core/plugin-api.ts`, which describes everything on `hd`. `hackdesk.export` (a
command) and `hackdesk.backlinks` (a section) are small examples to copy; `hackdesk.slides` is a view,
`hackdesk.outline` a view that edits, `hackdesk.search` a list, `hackdesk.markdown` has fences and `hackdesk.editor` is
the editor.

What `@hackdesk/plugin` and `@hackdesk/plugin/main` have is a promise to the plugins people write. The ones in
[`scripts/fixtures/plugin-api-v1`](../scripts/fixtures/plugin-api-v1/README.md) use all of it, and tests run them.

The user can turn off `hackdesk.ai`, `hackdesk.dictation` and `hackdesk.quick-hack`, and no other. To let them turn off
another one, add it to `CAN_BE_OFF` in `src/core/built-in-manifests.ts`: its commands then leave the menus with it.

Built-in plugins use the `hackdesk.` prefix, which other plugins can't use. A plugin that fails to load is turned off
and logged; the rest of HackDesk keeps working.
