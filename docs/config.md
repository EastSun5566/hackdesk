---
description: "Change HackDesk's appearance, editor mode, shortcuts, HackMD and Local Vault settings, or edit settings.json directly."
outline: deep
---

# Customize HackDesk

Open **Settings** with **Cmd+,** on macOS or **Ctrl+,** on Windows/Linux.

Changes save automatically. Use the reset control beside a section's title to restore its defaults.

Use **Search settings** to jump to a setting. For example, search `font` and choose **Editor font**.

## Change appearance

In **Settings → Appearance**, choose a theme, fonts, and text sizes. Use **Syntax colors** for code. Search the font picker for a font installed on your computer.

On macOS, choose a **Translucency** level under **Settings → Appearance → Sidebar**. Turn on **Translucent notes** there to let the desktop show through the note editor too.

![Appearance settings with the HackMD Neo dark preset](/custom-settings.png)

*HackDesk beta.13 with demonstration data.*

## Choose an editor mode

In **Settings → Editor**, choose Standard, Vim, Helix, Emacs, or experimental Kakoune.

Under **New tab opens**, choose **Empty page** or **Duplicate current note**.

On Windows and Linux, **Find in Note** keeps **Ctrl+F** in every mode except Emacs. To use Ctrl+F to scroll a page in Vim or Kakoune, give Find in Note another shortcut, or none, in **Settings → Shortcuts**.

Editor modes control text editing. [Workbench navigation](./keyboard-navigation.md) uses separate commands.

## Change shortcuts

In **Settings → Shortcuts**, find an action and record a shortcut. Use its reset control to restore the default. You can also disable `?`, `/`, and Space outside text editing.

Use the **Quick Hack** group to [change its global shortcut](./quick-hack.md#change-the-global-shortcut) or set a shortcut for the pin.

## Keep Quick Hack open

Turn on **Settings → Plugins → Quick Hack → Keep open after capture** to [start Quick Hack pinned](./quick-hack.md#keep-the-popup-open).

## Open HackDesk at login

Turn on **Settings → General → Open at login** to start HackDesk when you log in. The setting adds HackDesk to the system's own list of login items, so you can also change it there: **System Settings → General → Login Items** on macOS, the **Startup apps** list in Task Manager or Windows Settings, and your desktop's startup or autostart settings on Linux. Settings shows what the system will do. On macOS, it says when HackDesk still needs your approval in System Settings. On Linux, if you added a startup entry for HackDesk yourself, Settings leaves it for you to change.

Turn on **Start in background** to open no window at login. On macOS, HackDesk waits in the menu bar. On Windows and Linux, it waits in the tray, so the switch needs [Keep running in the tray](#keep-running-in-the-tray). At login a Linux panel can take a few seconds to show its tray; if none shows up, HackDesk opens its window after all. Click the tray icon, or start HackDesk again, to bring the window back.

## Keep running in the tray

On Windows and Linux, HackDesk quits when you close its last window, and the [Quick Hack](./quick-hack.md) shortcut stops with it. Turn on **Settings → General → Keep running in the tray** to leave HackDesk in the tray instead. The first time, a notification says so. Click the tray icon or start HackDesk again to bring a window back, and choose **Quit** in the tray icon's menu to quit. macOS always keeps HackDesk running in the menu bar, so it has no such setting.

On Linux, KDE Plasma, Xfce, Cinnamon and most other panels show the tray icon. Some panels open the menu on a left click instead of showing HackDesk. GNOME shows no tray icons unless an AppIndicator extension is installed. HackDesk doesn't need the tray: it quits once no HackDesk window is on screen, and starting it again brings a window back. Without a tray, **Keep running in the tray** is turned off, since nothing would bring HackDesk back. HackDesk can only tell that something claims to be a tray: on sway or Hyprland with a KDE app installed, a KDE service may claim it without showing icons. If HackDesk stays running with no icon to click, start it again to bring a window back.

## Manage HackMD and Local Vault

Use **Settings → HackMD** to connect an account. Choose **Connect another account** to add more, or **Switch** beside an existing account. Each account has its own saved token. Disconnecting removes the token and local offline copies; it does not delete remote notes.

Use **Settings → Vault** to add or remove local folders and manage named workspaces. Removing a folder from HackDesk does not delete its Markdown files.

## Edit settings.json

Quit HackDesk before editing. Keep unrelated fields. HackDesk reads changes on the next launch.

| Platform | File |
| --- | --- |
| macOS / Linux | `~/.hackdesk/settings.json` |
| Windows | `%USERPROFILE%\.hackdesk\settings.json` |

For example, merge these fields into your settings to use Vim mode and the Nightly icon.

```json
{
  "editor": { "mode": "vim" },
  "appIcon": "nightly"
}
```

Set tokens and vault paths through Settings. Do not copy them into shared configuration.

`appIcon` sets the Dock, taskbar, and window icon while HackDesk runs. Use `system` (the default) to follow the OS light/dark appearance, or pick a style in **Settings → General → App Icon**. Unknown values fall back to `system`.

## Protect your token

HackDesk encrypts tokens using the operating system. Existing plaintext tokens migrate when encryption is available. Do not edit encrypted token fields manually.

If the keyring is locked or unavailable, follow the Settings error message. Local Vault remains usable. Linux's plaintext keyring fallback cannot store new tokens.

On Linux desktops other than GNOME, KDE, Cinnamon, XFCE and similar (for example Hyprland, Sway or niri), and on KDE with KDE Wallet turned off, HackDesk uses the Secret Service keyring, such as gnome-keyring or KeePassXC. Make sure one is running and unlocked. To pick a different store, start HackDesk with `--password-store=<store>`.

## Recover damaged settings

If HackDesk cannot read its settings, it opens a recovery dialog:

- **Try Again** reloads the file after you fix it.
- **Reveal Settings File** locates it.
- **Quit** leaves it unchanged.
- **Back Up and Reset…** backs up the file beside the original and starts with defaults, after confirmation.

After resetting, reconnect HackMD and select your vault. **Settings → Advanced → Reset All Settings** also resets preferences without deleting vault files.
