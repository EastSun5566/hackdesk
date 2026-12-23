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
```

Add a new plugin to `src/core/built-in-manifests.ts`, too; that is how its commands and views reach the palette and the
shortcuts in Settings. To put one in a menu or the leader menu, list it in `src/lib/electron-menu-schema.ts` or
`src/lib/leader-keys.ts`. A command can have a `description`, `keywords`, an `icon` and `"when": "note"`,
which dims it while no saved note is selected (`src/core/plugin-manifest.ts` lists every field).

`src/pages/electron-home/plugins.ts` loads the code. A plugin's `ui.ts` exports a default function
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

`hd.commands.run` runs any command: another plugin's or one of HackDesk's own. `hd.ui.pick` lets the user pick from a
searchable list, and resolves to the item, or to null when they close it:

```ts
hd.commands.handle('hackdesk.example.greet', async () => {
  const picked = await hd.ui.pick({
    title: 'Greet',
    items: [{ id: 'hi', title: 'Hi' }, { id: 'hello', title: 'Hello', detail: 'More formal' }],
  });
  if (picked) hd.ui.notify(`${picked.title}!`);
});
```

HackDesk searches that list as the user types. To search it yourself, give `items` a function that gets what was typed,
as `hackdesk.palette` does.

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

A view shows a whole note in its tab, in place of the editor. Declare it in `plugin.json`:

```json
{ "contributes": { "views": [{ "id": "hackdesk.example.view", "title": "Outline", "match": { "language": "markdown" } }] } }
```

and register its component in `ui.tsx`. HackDesk adds the command "Show Outline", which also goes back to the editor.
With `"noteType": "slide"`, notes with `type: slide` get a button for it, too; with `"noteType": "any"`, every note does:

```tsx
export default definePlugin((hd) => {
  hd.views.register('hackdesk.example.view', ({ document, state, setState }) => (
    <button onClick={() => setState({ seen: true })}>{document.title}: {document.text.length} characters</button>
  ));
});
```

`document.text` includes unsaved changes and follows the typing in other panes. What a view gives `setState` stays with
its tab, also after a restart. A view that fails shows a message in its place; the note and its tab keep working.

A view edits its note with `document.edit`, one edit or a list. It works like typing: the note's other tabs show it at
once, and HackDesk saves it. This button marks the first task as done:

```tsx
const task = document.text.indexOf('- [ ]');
<button onClick={() => document.edit({ from: task + 3, to: task + 4, insert: 'x' })}>Done</button>
```

Positions are in `document.text`, also in a list of edits. When the note has changed since the view was drawn, HackDesk
moves the edit to where that text is now. Undo and redo keys work in every view without code for it: each call of
`document.edit` is one step.

`document.reveal(position)` goes to that place in the note's editor: the one in another pane, or else the editor comes
back in this tab.

A plugin can show a code fence as something else, such as a chart. Declare its language in `plugin.json`:

```json
{ "contributes": { "fences": [{ "language": "chart", "title": "Chart" }] } }
```

and draw it in `ui.ts`. Notes then show the chart in place of a ` ```chart ` fence, until the cursor enters it:

```ts
export default definePlugin((hd) => {
  hd.markdown.fences.register('chart', async ({ text, info }, element) => {
    const { drawChart } = await import('./chart');
    element.append(drawChart(text, info));
  });
});
```

`text` is what is in the fence and `info` what follows the language on its first line. When the text is wrong, throw an
error that says why: the note shows it in place of the chart. Never put note text in `innerHTML` unless a sanitizer has
been over it. What shows `math` fences also shows `$x$` and `$$`. Each language has one plugin; a second one that
declares it fails to load. Slides don't show plugins' fences yet.

A plugin can use another plugin. It names it in `plugin.json`, and HackDesk starts that one first:

```json
{ "requires": ["hackdesk.editor"] }
```

`hd.plugins.get` then gives what the other plugin offers. `hackdesk.editor` offers `addExtension`, which adds a CodeMirror
extension to every note's editor, open ones included. This one makes tabs 2 wide:

```ts
import { EditorState } from '@codemirror/state';
import type { EditorApi } from '../hackdesk.editor/api';

export default definePlugin((hd) => {
  hd.plugins.get<EditorApi>('hackdesk.editor').addExtension(EditorState.tabSize.of(2));
});
```

Such a plugin has nothing for the user to start it with, so it needs `"activation": ["startup"]`. When a plugin it
requires is missing, it is turned off, and the log says which one it needed.

To offer something, return a function. HackDesk calls it for each plugin that asks, with that plugin's `onStop`:

```ts
export default definePlugin((hd) => {
  const greetings = new Set<string>();
  return (user) => ({
    addGreeting(greeting: string) {
      greetings.add(greeting);
      user.onStop(() => greetings.delete(greeting));
    },
  });
});
```

A plugin can be turned off or reloaded while HackDesk runs. HackDesk takes away what it registered on `hd`, and what it
added to other plugins goes through their `user.onStop`. A plugin that starts something else stops it itself:

```ts
const timer = setInterval(checkReminders, 60_000);
hd.onStop(() => clearInterval(timer));
```

`hackdesk.editor` is the editor notes open in. It gets all it needs of HackDesk through one object, `EditorHost`
(`src/core/editor-host.ts`), and HackDesk uses it through `Editor` (`src/core/editors.ts`), so another plugin can take its
place. This is proposed API, like all of `hd.proposed`: it may still change, so only built-in plugins can use it.

`@hackdesk/plugin` is the only part of HackDesk a plugin may import; a lint rule refuses the rest. It is
`src/core/plugin-api.ts`, which describes everything on `hd`. `hackdesk.export` (a command) and
`hackdesk.backlinks` (a section) are small examples to copy; `hackdesk.slides` is a view, `hackdesk.outline` a view that edits, `hackdesk.palette` a list,
`hackdesk.markdown` has fences and `hackdesk.editor` is the editor.

Built-in plugins use the `hackdesk.` prefix, which other plugins can't use. A plugin that fails to load is turned off
and logged; the rest of HackDesk keeps working.
