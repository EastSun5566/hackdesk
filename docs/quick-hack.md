---
description: "Capture an idea from any app with a global shortcut. Quick Hack keeps a recoverable draft in your selected workspace."
outline: deep
---

# Capture a draft with Quick Hack

Capture an idea from any app. Quick Hack opens a recoverable, unsaved draft in your selected workspace.

## Prepare a destination

Before capturing, select a Local Vault, **My Workspace**, or a HackMD team.

## Capture an idea

1. Keep HackDesk running and press **Ctrl+Alt+H**. On macOS, press **Control+Option+H**. You can [choose other keys](#change-the-global-shortcut).
2. Type the text you want to keep. Markdown works as in the note editor (see [Write Markdown](#write-markdown)).
3. Choose **Capture**, or press **Cmd+Enter** on macOS, **Ctrl+Enter** on Windows/Linux.
4. Open HackDesk when ready to edit and save the draft.

![Quick Hack popup with a fictional idea in highlighted Markdown, the pin at the bottom left and the Capture button](/quick-hack.png)

*HackDesk beta.13 with demonstration text.*

With the pin off, **Capture** closes the popup and returns you to the app you were using. Press the shortcut again to close Quick Hack or bring it to the front if another window covers it.

## Write Markdown

- **Enter** continues a list, task list, numbered list, or quote. Press it on an empty item to end the list.
- **Tab** and **Shift+Tab** indent and outdent.
- **Cmd+B** / **Ctrl+B** makes the selection bold, and **Cmd+I** / **Ctrl+I** italic. Press again to undo the formatting.

## Keep the popup open

Select the pin or press **Cmd+Shift+P** / **Ctrl+Shift+P**. After each capture, the popup clears and stays open.

The pin lasts until you close the popup. To start pinned every time, turn on **Settings → General → Quick Hack → Keep open after capture**.

## Save or resume a draft

Press **Cmd+S** / **Ctrl+S** in the workbench to save the draft to its destination.

Escape closes the popup without submitting and preserves the input for reopening. A failed capture keeps the text visible with an error. Copy the text if HackDesk reports that it cannot persist or back up the capture.

## Change the global shortcut

In **Settings → Shortcuts → Quick Hack**, select **Open or close Quick Hack**, then press the new keys. Use **Pin Quick Hack** to change the shortcut inside the popup. Press Backspace while recording to disable either shortcut, or use reset to restore its default.

The global shortcut needs Cmd, Ctrl, or Alt plus a letter, number, function key, Space, arrow, or punctuation key. If the row says **Unavailable**, try different keys or quit the app using the shortcut and record it again.

The tray menu's **Quick Hack** action (in the macOS menu bar) is another way to open the popup. On Windows and Linux, clicking the tray icon shows HackDesk; right-click it for the menu. Fully quitting HackDesk stops the global shortcut; closing the macOS main window can leave HackDesk running in the background.

## Keep running in the tray

On Windows and Linux, HackDesk quits when you close its last window, and the global shortcut stops with it. To keep the shortcut ready, turn on **Settings → General → Quick Hack → Keep running in the tray**. Closing the last window then leaves HackDesk in the tray; the first time, a notification says so. Click the tray icon or start HackDesk again to bring a window back, and choose **Quit** in the tray icon's menu to quit. macOS always keeps HackDesk running in the menu bar, so it has no such setting.

### On Linux

- **Wayland:** HackDesk asks the desktop for the shortcut, and the desktop may ask you to confirm it, so the row says **Requested from your desktop**. KDE Plasma and GNOME 48 or later support this; GNOME 46 (Ubuntu 24.04) does not, so the row says **Unavailable on this desktop** there. The desktop also has to know which app is asking: add HackDesk to the applications menu (**Settings → General → Add to Menu** in the AppImage) and start it from there. Where the desktop can't do this, add a custom shortcut in its keyboard settings that runs `~/Applications/HackDesk.AppImage --quick-capture` (the path of your AppImage). It opens Quick Hack, or closes it when it is in front, like the global shortcut.
- **Without a shortcut:** right-click HackDesk in the dock or the applications menu and choose **Quick Hack**. The entry that **Add to Menu** writes has this action.
- **Tray:** KDE Plasma, Xfce, Cinnamon and most other panels show the tray icon. Some panels open the menu on a left click instead of showing HackDesk. GNOME shows no tray icons unless an AppIndicator extension is installed. HackDesk doesn't need the tray: on Linux it quits once no HackDesk window is on screen, and starting it again brings a window back. Without a tray, **Keep running in the tray** is turned off, since nothing would bring HackDesk back. HackDesk can only tell that something claims to be a tray: on sway or Hyprland with a KDE app installed, a KDE service may claim it without showing icons. If HackDesk stays running with no icon to click, start it again to bring a window back.
