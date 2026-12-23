import { app, Menu, nativeImage, Tray } from 'electron';

import { displayShortcutConfig } from '../../../src/lib/keyboard-shortcuts';
import { DEFAULT_QUICK_CAPTURE_TOGGLE_SHORTCUT } from '../../../src/lib/quick-capture-shortcuts';
import { createTrayIcon, onAppIconChanged } from './app-icon';
import type { TrayCommand } from './plugins/tray-commands';

type ApplicationTrayActions = {
  showMainWindow: () => void;
  showQuickCaptureWindow: () => void;
  runPluginCommand: (command: TrayCommand) => void;
};

export function createApplicationTray(
  actions: ApplicationTrayActions,
  quickHackShortcut: string = DEFAULT_QUICK_CAPTURE_TOGGLE_SHORTCUT,
) {
  const trayIcon = createTrayIcon();

  const tray = new Tray(trayIcon.isEmpty() ? nativeImage.createEmpty() : trayIcon);
  tray.setToolTip(app.getName());
  // The macOS menu bar uses a fixed template; elsewhere the tray shows the chosen icon and follows it.
  if (process.platform !== 'darwin') {
    const stopFollowingIcon = onAppIconChanged(() => {
      if (tray.isDestroyed()) {
        stopFollowingIcon();
        return;
      }
      const next = createTrayIcon();
      if (!next.isEmpty()) tray.setImage(next);
    });
  }
  setApplicationTrayMenu(tray, actions, quickHackShortcut);
  // Windows, and a Linux panel that sends a left click to the app (KDE and most others), get a click:
  // it shows HackDesk, as the menu's Show HackDesk does. The menu stays on the right button. macOS
  // opens the menu on any click.
  if (process.platform !== 'darwin') tray.on('click', () => actions.showMainWindow());

  return tray;
}

/** Builds the tray menu; called again when the Quick Hack hotkey or what plugins add changes. */
export function setApplicationTrayMenu(
  tray: Tray,
  { showMainWindow, showQuickCaptureWindow, runPluginCommand }: ApplicationTrayActions,
  quickHackShortcut: string,
  pluginCommands: TrayCommand[] = [],
) {
  if (tray.isDestroyed()) return;
  const shortcutLabel = displayShortcutConfig(quickHackShortcut, process.platform);
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: shortcutLabel ? `Quick Hack (${shortcutLabel})` : 'Quick Hack',
      click: showQuickCaptureWindow,
    },
    {
      label: `Show ${app.getName()}`,
      click: showMainWindow,
    },
    { type: 'separator' },
    ...pluginCommands.map((command) => ({
      // A single & marks the letter after it as a key on Windows and Linux.
      label: command.title.replaceAll('&', '&&'),
      click: () => runPluginCommand(command),
    })),
    ...(pluginCommands.length > 0 ? [{ type: 'separator' } as const] : []),
    {
      label: 'Quit',
      click: () => app.quit(),
    },
  ]));
}
