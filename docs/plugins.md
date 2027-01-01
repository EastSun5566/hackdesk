---
description: "Add your own plugins to HackDesk: put one in a folder, turn it on, reload it after a change, and start without plugins when one breaks."
outline: deep
---

# Extend HackDesk with plugins

A plugin adds commands, shortcuts, sections in Note Details, views of a note, and code fences that draw something. The editor, the command palette, slides and the outline are plugins that come with HackDesk. You can add your own, or have a coding agent write one.

::: warning
A plugin can do anything HackDesk can, such as read and change your notes. Turn one on only if you trust where it came from, as with an app you install.
:::

## Turn on a plugin

1. Open **Settings → Plugins** and choose **Open Folder**. It opens `~/.hackdesk/plugins`.
2. Put the plugin's folder in it.
3. Go back to **Settings → Plugins** and turn the plugin on. HackDesk shows what the plugin says it uses, and runs it once you choose **Turn On**.

The list of what a plugin uses comes from the plugin itself. It helps you decide; HackDesk does not enforce it. **Everything on this computer, in the background** means that the plugin also works while every window is closed, as long as HackDesk runs.

Turn a plugin off with the same switch. A plugin's own settings are on the same page. **Remove** moves its folder and settings to the Trash.

## Turn off AI, dictation or Quick Hack

They come with HackDesk, and each has a switch at the end of **Settings → Plugins**. Turned off, its commands, shortcuts and settings are gone. HackDesk keeps the settings for when you turn it on again. [Agent access](./agents.md) is not part of AI, and stays.

## Write a plugin

A plugin is a folder with two files. This one adds a command that says how long a note takes to read:

```text
~/.hackdesk/plugins/me.reading-time/
  plugin.json
  ui.tsx
```

`plugin.json` says what the plugin adds. Its `id` is the name of the folder: a name for you, a dot, and a name for the plugin.

```json
{
  "id": "me.reading-time",
  "version": "0.1.0",
  "api": "1",
  "title": "Reading Time",
  "description": "Says how long the open note takes to read.",
  "permissions": ["notes.read"],
  "contributes": {
    "commands": [{ "id": "me.reading-time.show", "title": "Show Reading Time", "when": "note" }]
  }
}
```

`ui.tsx` is what it does, in TypeScript and React:

```tsx
import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.commands.handle('me.reading-time.show', () => {
    const note = hd.documents.active();
    if (!note) return;
    const words = note.text.split(/\s+/).length;
    hd.ui.notify(`${note.title}: about ${Math.ceil(words / 200)} min`);
  });
});
```

Turn it on, then find **Show Reading Time** in the command palette.

HackDesk builds the plugin for you, so you need no Node.js. If the plugin uses npm packages, install them in its folder. Don't install React, CodeMirror or `@hackdesk/plugin`: they come from HackDesk.

[Write a HackDesk plugin](./plugin-api.md) shows everything else a plugin can add, with examples.

## Have a coding agent write one

Turn on [Agent access](./agents.md) and install the `hackdesk` command and skill there. Then ask your agent, for example: *Add a HackDesk command that opens a note for today.*

The agent writes the plugin and runs `hackdesk plugin apply`. HackDesk shows you what the plugin says it uses, and runs it once you choose **Turn On**. After that, the agent can change the plugin without asking you again, unless the plugin says it uses more. Turn it off in **Settings → Plugins** at any time.

## Reload after a change

HackDesk runs the version it built when you turned the plugin on, also after a restart. When you change the files, **Settings → Plugins** says **Files changed**. Choose **Reload** to run the new version.

To return to the version you had before, choose **Go Back**. HackDesk keeps the last five that worked. The plugin's files stay as they are, so **Reload** runs the new version again.

If the new version has an error, the page says where, and the version from before keeps running. **Copy** puts the error on the clipboard, for the agent that wrote the plugin. If the new version says it uses more than you allowed, HackDesk asks first.

## Start without plugins

If HackDesk crashes or hangs while your plugins start, it leaves them out the next time and tells you. Choose **Review**, turn off the plugin you suspect, then choose **Start Plugins**.

To leave them out yourself, quit HackDesk, then run this in [a terminal](./agents.md#use-hackdesk-from-a-terminal):

```bash
hackdesk --safe-mode
```
