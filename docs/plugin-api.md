---
description: "Everything a HackDesk plugin can add, with examples: commands, sections in Note Details, views, code fences, and extensions of the editor."
outline: deep
---

# Write a HackDesk plugin

A plugin is a folder in `~/.hackdesk/plugins`. [Extend HackDesk with plugins](./plugins.md) says how people turn one on. This page is for whoever writes it, a person or a coding agent. `hackdesk plugin docs` prints it.

## The loop

With HackDesk open and [Agent access](./agents.md) on, a terminal is all you need:

```bash
hackdesk plugin new me.daily
```

This makes a small plugin that works, in `~/.hackdesk/plugins/me.daily`. Edit its files, then run them:

```bash
hackdesk plugin apply me.daily
```

`apply` checks the plugin's types, builds it, and starts it in the open window. It prints what is wrong, with the file and line, or that the plugin works. The first time, it waits until the user allows the plugin in HackDesk, and again when `permissions` lists more than they allowed. If they haven't answered after 50 seconds, it prints the `hackdesk answer` command that waits for them.

| Command | What it does |
| --- | --- |
| `hackdesk plugin check <id>` | Finds errors without running anything. |
| `hackdesk plugin list` | JSON of every plugin: whether it is `on`, whether its files `changed`, and its `error`. |
| `hackdesk plugin logs <id>` | Prints what the plugin wrote to its console, and its errors. |
| `hackdesk plugin rollback <id>` | Goes back to the version from before the last change, and prints where its files are. Yours stay as they are. |
| `hackdesk plugin on <id>`, `off <id>` | Turns it on or off. |
| `hackdesk plugin remove <id>` | Moves it, its settings, its secrets and what it stored to the Trash. |

You need no Node.js. For an npm package, install it in the plugin's folder. Don't install React, CodeMirror or `@hackdesk/plugin`: they come from HackDesk.

## The files

```text
~/.hackdesk/plugins/me.daily/
  plugin.json     what the plugin declares: its commands, their keys, its sections, its views, its fences, its settings, its notes
  ui.tsx          what it does in each window (or ui.ts); it can import other files in the folder, CSS included
  main.ts         what it does without a window; a plugin has this, ui.tsx or both
  tsconfig.json   for your code editor; HackDesk doesn't use it
```

`plugin.json` needs these fields. An unknown field is an error.

| Field | Value |
| --- | --- |
| `id` | The folder's name: a name for you, a dot and a name for the plugin, in lowercase, like `me.daily`. |
| `version` | Like `0.1.0`. |
| `api` | `"1"`. |
| `title` | What people see. |
| `description` | Optional: what it does, in a sentence. |
| `permissions` | What it uses, for the user to read before they turn it on: `notes.read`, `notes.write`, `network`, `files`, `secrets`, `shell`, `background`. |
| `contributes` | What it adds; the rest of this page describes each part. |
| `requires` | Other plugins it uses. |
| `activation` | `["startup"]` runs `ui.tsx` as each window opens, and `main.ts` as HackDesk starts. Without it, that happens when something the plugin declares is first used. |

`ui.tsx` exports a function that gets `hd`, which is everything HackDesk offers. Every id a plugin declares starts with the plugin's own id.

The types describe all of `hd`: read `~/.hackdesk/plugin-types/hackdesk/src/core/plugin-api.d.ts`.

## Commands

A command is in the command palette and in **Settings → Shortcuts**. Declare it:

```json
{
  "contributes": {
    "commands": [{ "id": "me.daily.hello", "title": "Say Hello", "description": "Greets the open note.", "keywords": ["greet"], "when": "note" }],
    "keybindings": [{ "command": "me.daily.hello", "key": "mod+shift+h" }]
  }
}
```

`"when": "note"` dims it while no note is open. A key needs a modifier; `mod` is Command on macOS and Ctrl elsewhere. Then handle it:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.commands.handle('me.daily.hello', () => {
    const note = hd.documents.active();
    hd.ui.notify(note ? `Hello from ${note.title}.` : 'Hello.');
  });
});
```

`hd.commands.run` runs any command: another plugin's or one of HackDesk's own.

### Commands for agents

With [Agent access](./agents.md) on, coding agents can run the commands of a plugin. `args` says what an agent can give it, as JSON Schema:

```json
{
  "contributes": {
    "commands": [{
      "id": "me.daily.add",
      "title": "Add to Today",
      "description": "Adds a line to today's note.",
      "args": {
        "type": "object",
        "properties": { "text": { "type": "string", "description": "The line to add." } },
        "required": ["text"]
      }
    }]
  }
}
```

The handler gets the arguments, and the agent gets what it returns:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.commands.handle('me.daily.add', (args) => {
    const { text } = args as { text: string };
    hd.storage.set('lines', [...hd.storage.get<string[]>('lines') ?? [], text]);
    return 'Added.';
  });
});
```

Try it as an agent does: `hackdesk run me.daily.add --text "Met Ann"`. `hackdesk commands` lists all commands, HackDesk's own included.

`effect` says what the command does at most. An agent runs `read`, `view` and `edit` commands on its own, and `save` ones if the user lets agents save. HackDesk asks the user before each `confirm` one:

| `effect` | The command |
| --- | --- |
| `read` | Only gives something back |
| `view` | Changes only what HackDesk shows |
| `edit` | Changes text that isn't saved yet, or data of your plugin. This is what HackDesk assumes when you leave `effect` out |
| `save` | Writes to where notes are kept |
| `confirm` | Does what can't be undone, or reaches outside HackDesk, such as the clipboard, the web or another app |

- An argument is a `string`, a `number`, an `integer` or a `boolean`. A `string` can have an `enum` of the values it takes.
- HackDesk checks what an agent gives. Another plugin's `hd.commands.run` isn't checked.
- A command with a `required` argument isn't in the palette and can't have a key: nothing there could give it.
- Handle the command in [`main.ts`](#work-without-a-window) if it has to work while no window is open.

### A command that takes a while

A handler gets a second argument. `progress` gives whoever runs the command something before it is done, and `signal` says when nobody waits for it any more:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.commands.handle('me.daily.words', async (_args, { signal, progress }) => {
    let words = 0;
    for (const { uri, title } of hd.notes.list()) {
      signal.throwIfAborted();
      progress(title);
      words += (await hd.documents.open(uri)).text.split(/\s+/).length;
    }
    return words;
  });
});
```

Whoever runs it gives `onProgress` and `signal`, both optional:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.commands.handle('me.daily.show-words', async () => {
    const words = await hd.commands.run('me.daily.words', undefined, {
      signal: AbortSignal.timeout(10_000),
      onProgress: (title) => console.log('Reading', title),
    });
    hd.ui.notify(`${words} words`);
  });
});
```

- **Between the two files**: this works from `ui.tsx` to `main.ts` and to other plugins. What you give `progress` has to be JSON.
- **Cancelled**: `run` fails at once. Give `signal` to `fetch` and the like, so that the work ends, too.
- **The window closed** that ran the command: `signal` says so.
- **From `main.ts` to a window**: a command that `ui.tsx` handles gives `main.ts` only its result.

## Notes

Each note has a URI, such as `hackmd://note/<id>` or `vault://<folder>/<path>`. A new note that isn't saved yet has one, too.

| Call | What it gives |
| --- | --- |
| `hd.documents.active()` | The open note: its `uri`, `title` and `text`, with unsaved changes. Null when none is open. |
| `hd.documents.open(uri)` | The same for any note, open or not. |
| `hd.documents.onDidChange(listener)` | Calls `listener` when `active()` gives something else, also as the user types. |
| `hd.notes.list()` | The notes in the workspace the window shows: each one's `uri`, `title`, `workspace`, `folder`, `type`, `tags` and `updatedAt`. |
| `hd.notes.recent()` | The notes opened last, newest first: HackMD notes of any workspace, and those of the open Local Vault folder. |
| `hd.notes.search(query)` | The listed notes with these words, each with a `snippet` of its text. HackMD notes count once they were opened in HackDesk. |
| `hd.notes.onDidChange(listener)` | Calls `listener` when `list()` or `recent()` changes, such as after a note is deleted. |
| `hd.notes.backlinks(uri)` | The notes that link to an open or listed note. HackMD notes count once they were opened in HackDesk. |
| `hd.notes.show(uri)` | Shows the note in a tab. With `{ reveal: true }`, also in the sidebar. |
| `hd.folders.list()` | The folders of that workspace: each one's `id`, `title` and `parent`. The first is Root. |
| `hd.folders.active()` | The `id` of the folder selected in the sidebar, or null. |
| `hd.folders.show(id)` | Selects the folder in the sidebar. |
| `hd.folders.onDidChange(listener)` | Calls `listener` when `list()` or `active()` changes. |

This command goes to a note that links to the open one:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.commands.handle('me.daily.linked', async () => {
    const note = hd.documents.active();
    if (!note) return;
    const linking = await hd.notes.backlinks(note.uri);
    const picked = await hd.ui.pick({
      title: 'Linked from',
      items: linking.map(({ uri, title, workspace }) => ({ id: uri, title, detail: workspace })),
    });
    if (picked) await hd.notes.show(picked.id);
  });
});
```

This one lists what changed in the last week:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.commands.handle('me.daily.week', async () => {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60_000;
    const changed = hd.notes.list().filter(({ updatedAt }) => updatedAt && updatedAt > weekAgo);
    const picked = await hd.ui.pick({
      title: 'Changed this week',
      items: changed.map(({ uri, title, tags }) => ({ id: uri, title, detail: tags.join(', ') })),
    });
    if (picked) await hd.notes.show(picked.id);
  });
});
```

A component that follows the open note uses React's `useSyncExternalStore`, which works with `hd.notes` and `hd.folders` as well:

```tsx
import { useSyncExternalStore } from 'react';
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.slots.register('me.daily.tasks', () => {
    const note = useSyncExternalStore(hd.documents.onDidChange, hd.documents.active);
    const left = note?.text.match(/^\s*[-*] \[ \]/gm)?.length ?? 0;
    return left ? `${left} to do` : null;
  });
});
```

The listener runs on every key. When the work takes long, wait until the user pauses.

## Settings

HackDesk shows a plugin's settings in **Settings → Plugins** and keeps what the user chooses. Declare them:

```json
{
  "contributes": {
    "settings": {
      "minutes": { "type": "number", "title": "Minutes", "default": 25, "min": 5, "max": 90 },
      "sound": { "type": "boolean", "title": "Play a sound", "default": true },
      "label": { "type": "string", "title": "Label", "description": "Shown beside the time.", "default": "" },
      "end": {
        "type": "select", "title": "At the end", "default": "stop",
        "options": [{ "value": "stop", "title": "Stop" }, { "value": "again", "title": "Start again" }]
      }
    }
  }
}
```

`description`, `min` and `max` are optional. Then read them:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  const show = () => hd.ui.notify(`${hd.settings.get<number>('minutes')} minutes`);
  hd.commands.handle('me.daily.show', show);
  hd.settings.onDidChange(show);
});
```

`get` always gives a value that fits `plugin.json`: the default, when what was kept doesn't.

## Store something

`hd.storage` keeps JSON values, also after a restart and in every window:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.commands.handle('me.daily.count', async () => {
    const count = (hd.storage.get<number>('count') ?? 0) + 1;
    await hd.storage.set('count', count);
    hd.ui.notify(`${count} times`);
  });
});
```

Store `undefined` to remove a value. `hd.storage.onDidChange` tells when another window changed one. A plugin can store 1 MB, in `~/.hackdesk/plugin-data`, which anyone who can read your files can read: don't put a password there. Ask for a [secret](#ask-for-a-password-or-key) instead.

## Tell the user something

`hd.ui.notify('Time for a break', { description: '25 minutes' })` shows a message in the window. When HackDesk isn't in front, it is a notification of the system. For a failure, throw an error: HackDesk shows it.

## Ask the user to pick

`hd.ui.pick` shows a searchable list. It gives the item, or null when the user closes the list:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.commands.handle('me.daily.greet', async () => {
    const picked = await hd.ui.pick({
      title: 'Greet',
      items: [{ id: 'hi', title: 'Hi' }, { id: 'hello', title: 'Hello', detail: 'More formal' }],
    });
    if (picked) hd.ui.notify(`${picked.title}!`);
  });
});
```

HackDesk searches that list as the user types. To search it yourself, give `items` a function that gets what was typed. `back: { label, run }` makes Escape run something, such as showing the list this one was opened from.

## A section in Note Details

```json
{ "contributes": { "slots": [{ "slot": "details", "id": "me.daily.section", "title": "Example" }] } }
```

Its React component gets the note's `uri`, and `setCount` to show a number after its title:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.slots.register('me.daily.section', ({ uri }) => <p>About {uri}</p>);
});
```

## An item in the status line

The status line is at the bottom of the window. An item shows a few words there, and `command`, which is optional, makes it a button:

```json
{
  "contributes": {
    "commands": [{ "id": "me.daily.toggle", "title": "Start or Stop Timer" }],
    "slots": [{ "slot": "statusLine", "id": "me.daily.timer", "title": "Timer", "command": "me.daily.toggle" }]
  }
}
```

Its component gets nothing from HackDesk. This one keeps when the timer ends in `hd.storage`, so every window shows the same time, also after a restart:

```tsx
import { useEffect, useState } from 'react';
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  const secondsLeft = () => Math.max(0, Math.round(((hd.storage.get<number>('end') ?? 0) - Date.now()) / 1000));

  hd.commands.handle('me.daily.toggle', () => hd.storage.set('end', secondsLeft() ? undefined : Date.now() + 25 * 60_000));

  hd.slots.register('me.daily.timer', () => {
    const [seconds, setSeconds] = useState(secondsLeft);
    useEffect(() => {
      const show = () => setSeconds(secondsLeft());
      const timer = setInterval(show, 1000);
      const stop = hd.storage.onDidChange(show);
      return () => { clearInterval(timer); stop(); };
    }, []);
    return seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'Start';
  });
});
```

HackDesk sets the size and color. An item that shows nothing takes no space.

## A view of a note

A view shows a whole note in its tab, in place of the editor:

```json
{ "contributes": { "views": [{ "id": "me.daily.view", "title": "Length", "match": { "language": "markdown" } }] } }
```

HackDesk adds the command "Show Length", which also goes back to the editor. With `"noteType": "slide"`, notes with `type: slide` get a button for it, too; with `"noteType": "any"`, every note does.

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.views.register('me.daily.view', ({ document, setState }) => {
    const task = document.text.indexOf('- [ ]');
    return (
      <div>
        <button onClick={() => setState({ seen: true })}>{document.title}: {document.text.length} characters</button>
        {task >= 0 && (
          <button onClick={() => document.edit({ from: task + 3, to: task + 4, insert: 'x' })}>Finish the first task</button>
        )}
      </div>
    );
  });
});
```

`document.text` includes unsaved changes and follows the typing in other panes. What a view gives `setState` stays with its tab, also after a restart. A view that fails shows a message in its place; the note and its tab keep working.

A view edits its note with `document.edit`, one edit or a list. It works like typing: the note's other tabs show it at once, and HackDesk saves it. Positions are in `document.text`, also in a list of edits. When the note has changed since the view was drawn, HackDesk moves the edit to where that text is now. Undo and redo keys work in every view without code for it: each call of `document.edit` is one step.

`document.reveal(position)` goes to that place in the note's editor: the one in another pane, or else the editor comes back in this tab.

## A code fence that shows something else

```json
{ "contributes": { "fences": [{ "language": "chart", "title": "Chart" }] } }
```

Notes then show what the plugin draws in place of a ` ```chart ` fence, until the cursor enters it:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.fences.register('chart', ({ text }, element) => {
    for (const line of text.split('\n')) {
      const size = Number(line);
      if (Number.isNaN(size)) throw new Error(`"${line}" is not a number.`);
      const bar = document.createElement('div');
      bar.style.cssText = `width: ${size}%; height: 1em; background: currentColor`;
      element.append(bar);
    }
  });
});
```

`text` is what is in the fence and `info` what follows the language on its first line. When the text is wrong, throw an error that says why: the note shows it in place of the chart. Never put note text in `innerHTML` unless a sanitizer has been over it. What shows `math` fences also shows `$x$` and `$$`. Each language has one plugin; a second one that declares it fails to load. Slides don't show plugins' fences yet.

## The editor

`hackdesk.editor` lets a plugin add a [CodeMirror](https://codemirror.net/docs/) extension to every note's editor, open ones included. The plugin has to require it, and to start with the window, since the user has no way to start it:

```json
{ "requires": ["hackdesk.editor"], "activation": ["startup"] }
```

This one makes tabs 2 wide:

```tsx
import { EditorState } from '@codemirror/state';
import { definePlugin } from '@hackdesk/plugin';
import type { EditorApi } from '@hackdesk/plugin/editor';

export default definePlugin((hd) => {
  hd.plugins.get<EditorApi>('hackdesk.editor').addExtension(EditorState.tabSize.of(2));
});
```

This is not part of what [stays the same](#what-stays-the-same): it uses HackDesk's own copy of CodeMirror, and changes when HackDesk moves to a new version or another editor.

## Work without a window

`ui.tsx` runs in every window and ends with it. `main.ts` runs once, apart from the windows, and goes on while HackDesk does. Use it for what has to happen on time or on its own. To start with one:

```bash
hackdesk plugin new me.daily --with main
```

A plugin with a `main.ts` needs a permission, or it isn't built. `startup` starts it with HackDesk; without that, it starts when a command needs it:

```json
{ "permissions": ["background"], "activation": ["startup"] }
```

With this `main.ts`, the timer [in the status line](#an-item-in-the-status-line) says when it ends, also after you closed every window:

```ts
import { definePlugin } from '@hackdesk/plugin/main';

export default definePlugin((hd) => {
  let timer: NodeJS.Timeout | undefined;

  function wait() {
    clearTimeout(timer);
    const end = hd.storage.get<number>('end');
    if (!end) return;
    timer = setTimeout(() => {
      hd.ui.notify('Time for a break.');
      void hd.storage.set('end', undefined);
    }, end - Date.now());
  }

  hd.storage.onDidChange(wait);
  wait();
});
```

The two files share settings and storage: `ui.tsx` stores when the timer ends, and `main.ts` hears of it at once. They can also run each other's commands. A command that `ui.tsx` doesn't handle goes to `main.ts`:

```ts
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { definePlugin } from '@hackdesk/plugin/main';

export default definePlugin((hd) => {
  hd.commands.handle('me.daily.files', async () => {
    const files = await readdir(homedir());
    hd.ui.notify(`${files.length} files in your home folder`);
  });
});
```

`main.ts` can use Node and npm packages, except those with native code. It can't draw. It has `hd.commands`, `hd.documents`, `hd.providers`, `hd.secrets`, `hd.settings`, `hd.storage`, `hd.ui.notify` and `hd.onStop`; the types are in `~/.hackdesk/plugin-types/hackdesk/src/core/plugin-main-api.d.ts`.

- **Every window closed**: on Windows and Linux, HackDesk goes on only with **Keep running in the tray**. A command that needs a window then fails.
- **Other programs**: with the `shell` permission, `main.ts` finds the programs a terminal finds, also when HackDesk was opened from the Dock.
- **Clean up**: timers and servers end with the plugin. Use `hd.onStop` for what would stay, such as a file; it has 2 seconds.
- **Start**: the function you export has 30 seconds. Don't wait in it for what takes longer.
- **Errors**: one that nobody caught goes to the log and ends nothing. A `main.ts` that doesn't answer for 30 seconds, such as in an endless loop, is ended, and starts again with the next command.

## Ask for a password or key

A setting of the type `secret` is for an API token or a password. It needs a permission and a `main.ts`:

```json
{
  "permissions": ["background", "network", "secrets"],
  "contributes": {
    "commands": [{ "id": "me.daily.account", "title": "Show GitHub Account" }],
    "settings": {
      "token": { "type": "secret", "title": "GitHub token" }
    }
  }
}
```

The user fills it in on the Plugins page, and `main.ts` reads it:

```ts
import { definePlugin } from '@hackdesk/plugin/main';

export default definePlugin((hd) => {
  hd.commands.handle('me.daily.account', async () => {
    const token = await hd.secrets.get('token');
    if (!token) return hd.ui.notify('Add your GitHub token in Settings → Plugins.');
    const answer = await fetch('https://api.github.com/user', { headers: { Authorization: `Bearer ${token}` } });
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status}.`);
    const { login } = await answer.json() as { login: string };
    hd.ui.notify(`Signed in as ${login}`);
  });
});
```

- **Not filled in yet**: `get` gives null.
- **Kept encrypted** with the system's keyring. When that is locked, `get` fails.
- **Only in `main.ts`**: `ui.tsx` can't read a secret. Don't put it in `hd.storage`, a command's result or the log.
- **Ask each time** you need it, because the user can change it.
- HackDesk never gives a plugin the user's HackMD token.

## An AI plugin with your own key

This one adds a section to Note Details that has Claude summarize the note. It is all of `~/.hackdesk/plugins/me.summary`, and needs a key from the [Claude Console](https://platform.claude.com). Each summary sends the note to Anthropic and is billed to that key:

```json
{
  "id": "me.summary",
  "version": "0.1.0",
  "api": "1",
  "title": "Summary",
  "description": "Has Claude summarize the open note.",
  "permissions": ["background", "notes.read", "network", "secrets"],
  "contributes": {
    "commands": [{
      "id": "me.summary.write",
      "title": "Summarize Text",
      "args": { "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] }
    }],
    "slots": [{ "slot": "details", "id": "me.summary.section", "title": "Summary" }],
    "settings": { "key": { "type": "secret", "title": "Claude API key" } }
  }
}
```

`main.ts` has the key, so it asks Claude. The answer comes in parts, and each one goes to `progress`:

```ts
import { definePlugin } from '@hackdesk/plugin/main';

type Event = { type: string; delta?: { text?: string; stop_reason?: string }; error?: { message: string } };

/** What comes in a stream, one event at a time. */
async function* readEvents(body: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const part of body) {
    const lines = (rest + decoder.decode(part, { stream: true })).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (line.startsWith('data: ')) yield JSON.parse(line.slice('data: '.length)) as Event;
    }
  }
}

export default definePlugin((hd) => {
  hd.commands.handle('me.summary.write', async (args, { signal, progress }) => {
    const key = await hd.secrets.get('key');
    if (!key) throw new Error('Add your Claude API key in Settings → Plugins.');
    const answer = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21' },
      body: JSON.stringify({
        model: 'claude-opus-5-6',
        max_tokens: 16000,
        output_config: { effort: 'low' },
        stream: true,
        system: 'Summarize the note in at most three sentences, in the language it is in. Answer with the summary alone, as plain text.',
        messages: [{ role: 'user', content: (args as { text: string }).text }],
      }),
    });
    if (!answer.ok || !answer.body) {
      const { error } = await answer.json() as Event;
      throw new Error(`Claude answered ${answer.status}: ${error?.message}`);
    }
    let summary = '';
    let stopReason: string | undefined;
    for await (const { delta, error } of readEvents(answer.body)) {
      if (error) throw new Error(error.message);
      stopReason = delta?.stop_reason ?? stopReason;
      if (!delta?.text) continue;
      summary += delta.text;
      progress(summary);
    }
    // It can also end early, such as with "refusal".
    if (stopReason !== 'end_turn') throw new Error(`Claude did not finish: ${stopReason ?? 'the connection ended'}.`);
    return summary;
  });
});
```

`ui.tsx` shows it:

```tsx
import { useEffect, useRef, useState } from 'react';
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.slots.register('me.summary.section', ({ uri }) => {
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const running = useRef<AbortController | null>(null);
    // Another note is shown, or the section is closed.
    useEffect(() => () => running.current?.abort(), []);

    const summarize = async () => {
      const { signal } = running.current = new AbortController();
      setBusy(true);
      setText('');
      try {
        const note = await hd.documents.open(uri);
        await hd.commands.run('me.summary.write', { text: note.text }, { signal, onProgress: (summary) => setText(summary as string) });
      } catch (error) {
        if (!signal.aborted) setText((error as Error).message);
      } finally {
        setBusy(false);
      }
    };

    return (
      <>
        <p style={{ whiteSpace: 'pre-wrap' }}>{text}</p>
        <button style={{ color: 'var(--link-text-default)' }} onClick={() => (busy ? running.current?.abort() : void summarize())}>
          {busy ? 'Stop' : 'Summarize'}
        </button>
      </>
    );
  });
});
```

It uses `fetch`, so there is nothing to install. For more than one question and answer, [`@anthropic-ai/sdk`](https://www.npmjs.com/package/@anthropic-ai/sdk) does the reading of the stream for you, and tries again when a request fails: install it in the plugin's folder.

## A command in the tray

The menu of HackDesk's icon in the tray, or in the menu bar on macOS, can have commands of your plugin:

```json
{
  "contributes": {
    "commands": [{ "id": "me.daily.files", "title": "Count Files" }],
    "slots": [{ "slot": "menu.tray", "command": "me.daily.files" }]
  }
}
```

The item shows the command's title. A command that `main.ts` handles runs without a window. For one in `ui.tsx`, HackDesk shows its window first, and opens one when there is none. When a command fails, a notification says why.

A command with `"when": "note"` or a required argument can't be in the tray.

## Notes without a window

`main.ts` can open and edit any note by its URI. This one keeps a log: a command in `ui.tsx` stores which note is the log, and `main.ts` adds a line to it every hour.

```ts
import { definePlugin } from '@hackdesk/plugin/main';

export default definePlugin((hd) => {
  setInterval(async () => {
    const uri = hd.storage.get<string>('log');
    if (!uri) return;
    const note = await hd.documents.open(uri);
    await note.edit({ from: note.text.length, insert: `\n- ${new Date().toLocaleTimeString()}` });
  }, 60 * 60 * 1000);
});
```

- **Unsaved changes**: `text` has them, and your edit joins them. The user saves both.
- **Otherwise** HackDesk saves your edit at once, and an open tab shows it. `onWillSave` and `onDidSave` don't hear of it.
- **Positions** are in `note.text`. To edit again, use the note that `edit` returns: `note = await note.edit(…)`.
- **Someone else changed the note** since you opened it: `edit` fails. Open it again.

## Notes from somewhere else

A plugin can bring in notes from another place. They get a workspace of their own, below My Workspace, and open, change and save like any other. HackDesk keeps the unsaved text, and asks the user what to do when a note was changed elsewhere.

This one shows the user's gists. It is all of `~/.hackdesk/plugins/me.gist`, and needs [GitHub CLI](https://cli.github.com), logged in with `gh auth login`:

```json
{
  "id": "me.gist",
  "version": "0.1.0",
  "api": "1",
  "title": "GitHub Gist",
  "description": "Opens your gists as notes.",
  "permissions": ["background", "network", "shell"],
  "contributes": {
    "providers": [{ "scheme": "gist", "title": "GitHub Gist" }]
  }
}
```

```ts
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { definePlugin } from '@hackdesk/plugin/main';

type File = { filename: string; content?: string; truncated?: boolean };
type Gist = { id: string; updated_at: string; files: Record<string, File>; history?: { version: string }[] };

async function gh(args: string[], body?: object) {
  const running = promisify(execFile)('gh', ['api', ...args, ...(body ? ['--input', '-'] : [])], { maxBuffer: 64 * 1024 * 1024 });
  if (body) running.child.stdin?.end(JSON.stringify(body));
  const { stdout } = await running.catch((error) => {
    throw new Error(error.code === 'ENOENT' ? 'Install GitHub CLI and run: gh auth login' : error.stderr?.trim() || error.message);
  });
  return stdout;
}

const toGist = (json: string) => JSON.parse(json) as Gist;
/** Null when there is no such gist any more. */
const getGist = (id: string) => gh([`gists/${id}`]).then(toGist, (error: Error) => {
  if (error.message.includes('HTTP 404')) return null;
  throw error;
});
const change = (id: string, files: object) => gh([`gists/${id}`, '--method', 'PATCH'], { files }).then(toGist);

/** A gist is a note if it has a Markdown file: the first one. */
const getFiles = ({ files }: Gist) => Object.values(files).filter(({ filename }) => /\.(md|markdown)$/i.test(filename));
const getFile = (gist: Gist) => getFiles(gist).at(0);
const getTitle = ({ filename }: File) => filename.replace(/\.\w+$/, '');
const getRevision = ({ history }: Gist) => history?.[0]?.version;

function checkText(text: string) {
  if (!text.trim()) throw new Error('A gist can’t be empty.');
}
/** Without this file or its name, another one could be the first. */
function checkOnlyFile(gist: Gist) {
  if (getFiles(gist).length > 1) throw new Error('This gist has more than one Markdown file. Rename or delete it on GitHub.');
}

export default definePlugin((hd) => {
  hd.providers.register('gist', {
    async list() {
      const lines = await gh(['gists?per_page=100', '--paginate', '--jq', '.[]']);
      return {
        notes: lines.split('\n').filter(Boolean).map(toGist).flatMap((gist) => {
          const file = getFile(gist);
          return file ? [{ id: gist.id, title: getTitle(file), updatedAt: Date.parse(gist.updated_at) }] : [];
        }),
      };
    },
    async read(id) {
      const gist = await getGist(id);
      const file = gist && getFile(gist);
      if (!file) return null;
      if (file.truncated) throw new Error('This gist is over 1 MB. GitHub gives only a part of it.');
      return { title: getTitle(file), text: file.content ?? '', revision: getRevision(gist) };
    },
    async write(id, { title, text, revision }) {
      checkText(text);
      const gist = await getGist(id);
      const file = gist && getFile(gist);
      if (!file || getRevision(gist) !== revision) return null;
      if (title !== getTitle(file)) checkOnlyFile(gist);
      const filename = title + file.filename.slice(getTitle(file).length);
      return { revision: getRevision(await change(id, { [file.filename]: { filename, content: text } })) };
    },
    async create({ title, text }) {
      checkText(text);
      const files = { [`${title}.md`]: { content: text } };
      const gist = toGist(await gh(['gists', '--method', 'POST'], { public: false, files }));
      return { id: gist.id, revision: getRevision(gist) };
    },
    async delete(id) {
      const gist = await getGist(id);
      const file = gist && getFile(gist);
      if (!file) return;
      checkOnlyFile(gist);
      // Its other files stay.
      if (Object.keys(gist.files).length > 1) await change(id, { [file.filename]: null });
      else await gh([`gists/${id}`, '--method', 'DELETE']);
    },
  });
});
```

`scheme` is a word of 2 to 20 lowercase letters. It names the notes, as in `gist://note/<id>`. `title` is what people see.

| | |
| --- | --- |
| `list()` | All the notes, each with an `id` and a `title`, and if you have them a `folder` and `updatedAt`. Also `folders`, each with an `id`, a `title` and a `parent`. |
| `read(id)` | The note's `title`, `text` and `revision`, or null when there is none. |
| `write(id, { title, text, revision })` | Saves it and returns the new `revision`. Return null, and save nothing, when the note is no longer at the `revision` you get. |
| `create({ title, text, folder })` | Optional. Returns the new note's `id` and `revision`. |
| `delete(id)`, `moveNote(id, folder)` | Optional. |
| `createFolder({ title, parent })` | Optional. Returns the new folder's `id`. |
| `updateFolder(id, { title })`, `moveFolder(id, parent)`, `deleteFolder(id)` | Optional. |

- **Offer only what works**: HackDesk shows **New Note**, **Delete** and the rest only when the provider has them.
- **`id`** always stays the same, also when the title changes.
- **`revision`** is anything that changes with the note: a hash, a date, a version. Without it, HackDesk reads the note before it saves and compares the text, which takes longer.
- **Errors**: throw one with a message for the user. HackDesk shows it and keeps the unsaved text. A call that takes 30 seconds fails.
- **Start**: call `hd.providers.register` before the function you export ends. HackDesk starts the plugin when it needs its notes, so it needs no `"activation"`.

## When a note is saved

`main.ts` can change a note before it is saved. This one keeps the date in `updated:`, in the front matter:

```json
{ "permissions": ["background", "notes.read", "notes.write"], "activation": ["startup"] }
```

```ts
import { definePlugin, splitFrontMatter } from '@hackdesk/plugin/main';

export default definePlugin((hd) => {
  hd.documents.onWillSave((note) => {
    const { yaml } = splitFrontMatter(note.text);
    const line = yaml === null ? null : /^updated: (.*)$/m.exec(yaml);
    if (!line) return;
    // The front matter starts after `---` and a new line.
    const from = '---\n'.length + line.index + 'updated: '.length;
    return { from, to: from + line[1].length, insert: new Date().toISOString().slice(0, 10) };
  });
  hd.documents.onDidSave((note) => console.log('Saved', note.title));
});
```

| | |
| --- | --- |
| `hd.documents.onWillSave(listener)` | Calls `listener` with the note's `uri`, `title` and `text`. Return an edit, several or nothing. |
| `hd.documents.onDidSave(listener)` | Calls `listener` with what was saved. A new note has a `draft://` URI before its first save and its real one here. |

- **Positions** are in `note.text`, also when the user types meanwhile. Undo doesn't take your edits back.
- **Time**: a save waits 2 seconds for all plugins together, then goes on without the rest. A plugin that fails or is too slow at 3 saves in a row isn't asked again until you reload it.
- **Which saves**: those of a note in a tab that has changes. Quick Hack and changes made outside HackDesk don't count.

## Colors

Use HackDesk's CSS variables, so a plugin fits every theme, light and dark:

| Variable | For |
| --- | --- |
| `--text-default`, `--text-subtle` | Text, and text that matters less |
| `--background-default`, `--background-muted` | What is under the text, and a box on it |
| `--background-hover`, `--background-selected` | A row under the pointer, and the chosen one |
| `--border-default`, `--border-subtle` | A field's border, and a line between parts |
| `--primary-default`, `--primary-foreground` | A main button, and its text |
| `--link-text-default` | Links |
| `--state-success-text`, `--state-warning-text`, `--state-danger-text` | Text that says how something went |

```css
.me-daily-box {
  color: var(--text-default);
  background: var(--background-muted);
  border: 1px solid var(--border-subtle);
}
```

## Offer something to other plugins

Return a function. HackDesk calls it for each plugin that asks with `hd.plugins.get`, with that plugin's `onStop`:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin(() => {
  const greetings = new Set<string>();
  return (user) => ({
    addGreeting(greeting: string) {
      greetings.add(greeting);
      user.onStop(() => greetings.delete(greeting));
    },
  });
});
```

When a plugin it requires is missing, a plugin is turned off.

## Clean up

A plugin can be turned off or replaced while HackDesk runs. HackDesk takes away what it registered on `hd`. What `ui.tsx` started itself, it stops itself:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  const timer = setInterval(() => hd.ui.notify('Time for a break.'), 3_600_000);
  hd.onStop(() => clearInterval(timer));
});
```

## Find out what went wrong

An error can come after a plugin has started, for example when someone uses a view. Write what you want to know with `console.log`, `console.warn` or `console.error`, then read it:

```bash
hackdesk plugin logs me.daily
```

```text
10:32:05 log   HackDesk built 0.1.0.
10:32:09 log   opening 2026-12-23
10:32:09 error helper.ts:3:8 Cannot read properties of null (reading 'title')
```

Errors nobody caught are there too, with their place in your files. Don't replace `console`: only what goes through HackDesk's is in the log. HackDesk keeps the last 200 lines of each plugin until it quits, and writes them to no file.

## What stays the same

From HackDesk 2.0.0 on, a plugin keeps working when HackDesk is updated:

- **Nothing in this guide is renamed, removed or changed**, except [the editor](#the-editor). What `hd` gives a plugin only gets more, so ignore what you don't know.
- **What is added has a version**, such as "Since 1.1" here. A plugin that needs it says `"api": "1.1"` in `plugin.json`, and an older HackDesk then asks for an update.
- **A change that would break plugins** needs a new version, `"api": "2"`. HackDesk keeps running plugins for the old one for at least two more minor releases.

Names may still change in the betas before 2.0.0. `hd.proposed` is only for built-in plugins and may always change, and so may the elements and classes of HackDesk's own pages.

## What a plugin can't do yet

`ui.tsx` may import only `@hackdesk/plugin`, the packages HackDesk provides, and what is in its own folder.
