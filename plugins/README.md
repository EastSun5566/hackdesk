# Built-in plugins

Each folder here is a plugin that ships with HackDesk, as [RFC 0001](../rfcs/0001-plugin-system.md) describes. The
folder is named after the plugin's id:

```text
plugins/
  hackdesk.example/
    plugin.json   what the plugin declares: its commands and their keys
    ui.ts         optional: runs in each window when one of its commands first runs
```

`src/core/plugins.ts` reads every `plugin.json` when the app is built. A plugin's `ui.ts` exports a default function
that receives `hd` and handles the commands its `plugin.json` declares:

```ts
export default (hd) => {
  hd.commands.handle('hackdesk.example.hello', () => {
    // …
  });
};
```

Built-in plugins use the `hackdesk.` prefix, which other plugins can't use. A plugin that fails to load is turned off
and logged; the rest of HackDesk keeps working.
