# Built-in plugins

Each folder here is a plugin that ships with HackDesk, as [RFC 0001](../rfcs/0001-plugin-system.md) describes. The
folder is named after the plugin's id:

```text
plugins/
  hackdesk.example/
    plugin.json   what the plugin declares: its commands, their keys, its slots
    ui.tsx        optional (or ui.ts): runs in each window when something the plugin declares is first used
```

Add a new plugin to `src/core/built-in-manifests.ts`, too; that is how its commands reach the menus, the leader menu, the
palette and the shortcuts in Settings. A command can have a `description`, `keywords`, an `icon` and `"when": "note"`,
which dims it while no saved note is selected (`src/core/plugin-manifest.ts` lists every field).

`src/pages/electron-home/built-in-plugins.ts` loads the code. A plugin's `ui.ts` exports a default function
that receives `hd` and handles the commands its `plugin.json` declares:

```ts
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.commands.handle('hackdesk.example.hello', () => {
    const note = hd.documents.active();
    hd.ui.notify(note ? `Hello from ${note.title}.` : 'Hello.');
  });
});
```

A plugin can also add a section to Note Details. Declare it in `plugin.json`:

```json
{ "contributes": { "slots": [{ "slot": "details", "id": "hackdesk.example.section", "title": "Example" }] } }
```

and render it in `ui.tsx` with a React component. It gets the note's `uri`, and `setCount` to show a number after its
title:

```tsx
export default definePlugin((hd) => {
  hd.slots.render('hackdesk.example.section', ({ uri }) => <p>About {uri}</p>);
});
```

`@hackdesk/plugin` is the only part of HackDesk a plugin may import; a lint rule refuses the rest. It is
`src/core/plugin-api.ts`, which describes everything on `hd`. `hackdesk.export` (a command) and
`hackdesk.backlinks` (a section) are small examples to copy.

Built-in plugins use the `hackdesk.` prefix, which other plugins can't use. A plugin that fails to load is turned off
and logged; the rest of HackDesk keeps working.
